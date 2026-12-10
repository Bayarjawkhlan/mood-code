import { Trans, useLingui } from '@lingui/react/macro'
import { memo, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { ComputeNotice } from '@/features/environments/components/compute-notice'
import { MemoryChatLine } from '@/features/memory/components/memory-chat-line'
import { ThreadResultCard } from '@/features/orchestration/components/thread-result-card'
import { PrCards } from '@/features/pull-requests/components/pr-card'
import { PathScopeProvider } from '@/features/response-links/components/path-scope-provider'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { ChatItem, LinkedPullRequest, SubThread, UserItem } from '@/features/workspace/types'
import { formatDuration } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, GitForkIcon, Undo2Icon } from 'lucide-react'
import { snapshotRefOf } from '../snapshots'
import { transcriptRows } from '../tool-runs'
import type { TranscriptRow } from '../types'
import { filterTranscript, revertBlockedReason, useSkillNames, useThreadField } from '../utils'
import { ChatItemView } from './chat-items'
import { HandoffDraft } from './handoff-draft'
import { SubThreadCard } from './sub-thread-card'
import { SubagentGroup } from './subagent-group'
import { SwitchNotice } from './switch-notice'
import { ToolRun } from './tool-run'

type ChatTranscriptProps = {
  threadId: string
  items: Array<ChatItem>
  subThreads: Array<SubThread>
  isRunning: boolean
  // False for CLIs that cannot rewind their chat: the action then restores files only.
  canRewindChat: boolean
  onRewind?: (item: UserItem) => void
  onForkFrom?: (itemId: string) => void
}

export const ChatTranscript = ({
  threadId,
  items,
  subThreads,
  isRunning,
  canRewindChat,
  onRewind,
  onForkFrom
}: ChatTranscriptProps) => {
  const { t } = useLingui()

  const skillNames = useSkillNames(threadId)
  const agent = useThreadField(threadId, 'agent')
  const toolCalls = useSettings((state) => state.toolCalls)
  const pullRequests = useThreadField(threadId, 'pullRequests')
  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))

  const rows = useMemo(
    () => transcriptRows(filterTranscript(items, toolCalls), subThreads, isRunning),
    [items, toolCalls, subThreads, isRunning]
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
  const rewindBlockedReason = (item: UserItem) => {
    if (isRunning) return t`Stop the current turn to rewind`
    if (!canRewindChat) return revertBlockedReason(item.fileSnapshot)
    if (item.beforeHandoff) return t`Sent to the agent this thread had before a hand-off`
    return item.messageId === null ? t`Sent before rewinding was supported` : null
  }
  const renderRow = (row: TranscriptRow): ReactNode => {
    switch (row.kind) {
      case 'item':
        return (
          <ChatRow
            key={row.item.id}
            threadId={threadId}
            item={row.item}
            skillNames={skillNames}
            subThread={row.subThread}
            pullRequests={cardsByItem.get(row.item.id)}
            rewindBlocked={row.item.kind === 'user' ? rewindBlockedReason(row.item) : null}
            canRewindChat={canRewindChat}
            onRewind={onRewind}
            onForkFrom={onForkFrom}
          />
        )
      case 'run':
        return <ToolRun key={row.id} items={row.items} />
      case 'work':
        return (
          <WorkFold key={row.id} durationMs={row.durationMs} costUsd={row.costUsd}>
            {row.rows.map(renderRow)}
          </WorkFold>
        )
      case 'subagents': {
        const [first] = row.subThreads
        if (row.subThreads.length === 1 || !agent) {
          return first ? <SubThreadCard key={row.id} threadId={threadId} subThread={first} /> : null
        }
        return <SubagentGroup key={row.id} threadId={threadId} agent={agent} subThreads={row.subThreads} />
      }
    }
  }
  return <PathScopeProvider threadId={threadId}>{rows.map(renderRow)}</PathScopeProvider>
}

type ChatRowProps = {
  threadId: string
  item: ChatItem
  skillNames: ReadonlySet<string>
  subThread: SubThread | undefined
  // Linked pull requests whose card sits under this item.
  pullRequests: ReadonlyArray<LinkedPullRequest> | undefined
  rewindBlocked: string | null
  canRewindChat: boolean
  onRewind?: (item: UserItem) => void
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

const ChatRowItem = ({
  threadId,
  item,
  skillNames,
  subThread,
  rewindBlocked,
  canRewindChat,
  onRewind,
  onForkFrom
}: ChatRowProps) => {
  const { t } = useLingui()

  const rewindLabel = (user: UserItem) => {
    if (!canRewindChat) return t`Restore files to before this prompt`
    return snapshotRefOf(user.fileSnapshot) ? t`Rewind and restore files` : t`Rewind`
  }

  switch (item.kind) {
    case 'subThread':
      return subThread ? <SubThreadCard threadId={threadId} subThread={subThread} /> : null
    case 'user':
      return (
        <MessageActions align='end'>
          <ChatItemView item={item} skillNames={skillNames} />
          {onRewind ? (
            <ActionButton label={rewindLabel(item)} blocked={rewindBlocked} onClick={() => onRewind(item)}>
              <Undo2Icon />
            </ActionButton>
          ) : null}
          {onForkFrom ? (
            <ActionButton
              label={t`Fork from here`}
              blocked={
                item.beforeHandoff
                  ? t`Sent to the agent this thread had before a hand-off`
                  : item.messageId === null
                    ? t`Sent before forking was supported`
                    : null
              }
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
      if (item.action?.kind === 'switchBack') return <SwitchNotice threadId={threadId} item={item} />
      return item.action || item.conflicts ? (
        <ComputeNotice threadId={threadId} item={item} />
      ) : (
        <ChatItemView item={item} />
      )
    case 'tool':
    case 'thinking':
    case 'questions':
      return <ChatItemView item={item} />
    case 'memory':
      return <MemoryChatLine threadId={threadId} item={item} />
    case 'handoff':
      return <HandoffDraft threadId={threadId} item={item} />
    case 'threadResult':
      return <ThreadResultCard item={item} />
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

type WorkFoldProps = { durationMs: number | null; costUsd: number | null; children: ReactNode }

const WorkFold = ({ durationMs, costUsd, children }: WorkFoldProps) => {
  const [isOpen, setOpen] = useState(false)

  const duration = durationMs === null ? null : formatDuration(durationMs)
  const cost = costUsd === null ? null : costUsd.toFixed(4)
  return (
    <div className='flex flex-col gap-3'>
      <button
        type='button'
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
        className={cn(
          'flex items-center gap-1 rounded-sm text-left text-xs text-muted-foreground focus-ring hover:text-foreground',
          isOpen && 'border-b pb-2'
        )}
      >
        {duration === null ? <Trans>Show the work</Trans> : <Trans>Worked for {duration}</Trans>}
        {cost === null ? null : <span className='tabular-nums opacity-70'>· ${cost}</span>}
        <ChevronDownIcon className={cn('size-3 shrink-0 transition-transform', !isOpen && '-rotate-90')} />
      </button>
      {isOpen ? children : null}
    </div>
  )
}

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
