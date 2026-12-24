import { useLingui as useLinguiContext } from '@lingui/react'
import { Trans, useLingui } from '@lingui/react/macro'
import { memo, useMemo } from 'react'
import type { ReactNode } from 'react'
import { StatusRing } from '@/components/status-ring'
import { ComputeNotice } from '@/features/environments/components/compute-notice'
import { MemoryChatLine } from '@/features/memory/components/memory-chat-line'
import { ThreadHandoffCard } from '@/features/orchestration/components/thread-handoff-card'
import { ThreadQuestionCard } from '@/features/orchestration/components/thread-question-card'
import { ThreadResultCard } from '@/features/orchestration/components/thread-result-card'
import { PreviewCards } from '@/features/previews/components/preview-cards'
import { turnPreviews } from '@/features/previews/detect'
import type { PreviewRef } from '@/features/previews/types'
import { PrCards } from '@/features/pull-requests/components/pr-card'
import { PathScopeProvider } from '@/features/response-links/components/path-scope-provider'
import { useThreadPathScope } from '@/features/response-links/utils'
import { AutomationProposalCard } from '@/features/schedules/components/automation-proposal-card'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useCommandKeys } from '@/features/shortcuts/store'
import { formatCombo } from '@/features/shortcuts/utils'
import type { ChatItem, LinkedPullRequest, SubThread, ToolItem, UserItem } from '@/features/workspace/types'
import { formatDuration } from '@/features/workspace/utils'
import { formatClock, useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { ChevronRightIcon, GitForkIcon, Undo2Icon } from 'lucide-react'
import { rowItemIds, useFoundItemId, useRevealAt, useRevealable } from '../reveal'
import { snapshotRefOf } from '../snapshots'
import { formatCost, formatTimer, ledgerTurns, lineTotals, workedSummary } from '../tool-runs'
import type { LedgerTurn, TranscriptRow } from '../types'
import { filterTranscript, revertBlockedReason, useNow, useSkillNames, useThreadField } from '../utils'
import { ChatItemView, PromptLine } from './chat-items'
import { ChildThreadsGroup } from './child-threads-group'
import { HandoffDraft } from './handoff-draft'
import { SubThreadCard } from './sub-thread-card'
import { SubagentGroup } from './subagent-group'
import { SwitchNotice } from './switch-notice'
import { ToolRun } from './tool-run'
import { WorktreeNotice } from './worktree-notice'

type ChatTranscriptProps = {
  threadId: string
  items: Array<ChatItem>
  subThreads: Array<SubThread>
  isRunning: boolean
  // False for CLIs that cannot rewind their chat: the action then restores files only.
  canRewindChat: boolean
  onRewind?: (item: UserItem) => void
  onForkFrom?: (itemId: string) => void
  // A bot's chat shows only some channels' turns, and a source line above each prompt.
  turnFilter?: (prompt: UserItem | null) => boolean
  promptHeader?: (prompt: UserItem) => ReactNode
}

export const ChatTranscript = ({
  threadId,
  items,
  subThreads,
  isRunning,
  canRewindChat,
  onRewind,
  onForkFrom,
  turnFilter,
  promptHeader
}: ChatTranscriptProps) => {
  const { t } = useLingui()

  const skillNames = useSkillNames(threadId)
  const agent = useThreadField(threadId, 'agent')
  const toolCalls = useSettings((state) => state.toolCalls)
  const pullRequests = useThreadField(threadId, 'pullRequests')
  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))
  const { root } = useThreadPathScope(threadId)
  const foundId = useFoundItemId(toolCalls !== 'all')

  const turns = useMemo(
    () => ledgerTurns(filterTranscript(items, toolCalls, foundId), subThreads, isRunning),
    [items, toolCalls, foundId, subThreads, isRunning]
  )
  // From every item, so cards stay when Settings hides tool calls.
  const previews = useMemo(() => turnPreviews(items, root), [items, root])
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
    if (item.imported) return t`Came with the imported session`
    if (!canRewindChat) return revertBlockedReason(item.fileSnapshot)
    if (item.beforeHandoff) return t`Sent to the agent this thread had before a hand-off`
    return item.messageId === null ? t`Sent before rewinding was supported` : null
  }
  const forkBlockedReason = (item: UserItem) => {
    if (item.imported) return t`Came with the imported session`
    if (item.beforeHandoff) return t`Sent to the agent this thread had before a hand-off`
    return item.messageId === null ? t`Sent before forking was supported` : null
  }
  const renderRow = (row: TranscriptRow, isFlat: boolean): ReactNode => {
    switch (row.kind) {
      case 'item':
        return (
          <ChatRow
            key={row.item.id}
            threadId={threadId}
            item={row.item}
            subThread={row.subThread}
            pullRequests={cardsByItem.get(row.item.id)}
          />
        )
      case 'run':
        return <ToolRun key={row.id} items={row.items} isFlat={isFlat} />
      case 'work':
        return (
          <WorkFold key={row.id} durationMs={row.durationMs} tools={row.tools} itemIds={rowItemIds(row)}>
            {row.rows.map((inner) => renderRow(inner, true))}
          </WorkFold>
        )
      case 'subagents': {
        const [first] = row.subThreads
        if (!agent) return first ? <SubThreadCard key={row.id} threadId={threadId} subThread={first} /> : null
        return <SubagentGroup key={row.id} threadId={threadId} agent={agent} subThreads={row.subThreads} />
      }
      case 'childThreads':
        return agent ? (
          <ChildThreadsGroup key={row.id} threadId={threadId} agent={agent} threadIds={row.threadIds} />
        ) : null
    }
  }
  const shown = turnFilter ? turns.filter((turn) => turnFilter(turn.prompt)) : turns
  return (
    <PathScopeProvider threadId={threadId}>
      {shown.map((turn, index) => (
        <LedgerTurnView
          key={turn.id}
          turn={turn}
          isFirst={index === 0}
          header={turn.prompt && promptHeader ? promptHeader(turn.prompt) : null}
          previews={turn.prompt ? previews.get(turn.prompt.id) : undefined}
          skillNames={skillNames}
          canRewindChat={canRewindChat}
          rewindBlocked={turn.prompt ? rewindBlockedReason(turn.prompt) : null}
          forkBlocked={turn.prompt ? forkBlockedReason(turn.prompt) : null}
          onRewind={onRewind}
          onForkFrom={onForkFrom}
        >
          {turn.rows.map((row) => renderRow(row, false))}
        </LedgerTurnView>
      ))}
    </PathScopeProvider>
  )
}

type LedgerTurnViewProps = {
  turn: LedgerTurn
  isFirst: boolean
  previews: ReadonlyArray<PreviewRef> | undefined
  skillNames: ReadonlySet<string>
  canRewindChat: boolean
  rewindBlocked: string | null
  forkBlocked: string | null
  onRewind?: (item: UserItem) => void
  onForkFrom?: (itemId: string) => void
  header: ReactNode
  children: ReactNode
}

const LedgerTurnView = ({
  turn,
  isFirst,
  previews,
  skillNames,
  canRewindChat,
  rewindBlocked,
  forkBlocked,
  onRewind,
  onForkFrom,
  header,
  children
}: LedgerTurnViewProps) => {
  const { t } = useLingui()
  useDateFormat()

  const { prompt } = turn
  const number = turn.number === null ? null : String(turn.number).padStart(2, '0')
  const sentAt = prompt?.sentAt
  return (
    <section
      aria-label={number === null ? undefined : t`Turn ${number}`}
      className={cn(
        'relative grid grid-cols-[52px_minmax(0,1fr)]',
        !isFirst &&
          'mt-6 pt-6 before:absolute before:top-0 before:right-0 before:left-[52px] before:border-t before:border-line'
      )}
    >
      <div className='flex flex-col font-mono leading-6 tabular-nums'>
        {number === null ? null : <span className='text-[12px] text-fg2'>{number}</span>}
        {sentAt === undefined ? null : (
          <span className='text-[10.5px] leading-3 text-muted-foreground'>{formatClock(sentAt)}</span>
        )}
      </div>
      <div className='flex min-w-0 flex-col gap-2.5'>
        {header}
        {prompt ? <PromptLine item={prompt} skillNames={skillNames} /> : null}
        {children}
        {previews ? <PreviewCards previews={previews} isInThread /> : null}
        {prompt && !turn.isRunning ? (
          <TurnFooter
            prompt={prompt}
            tools={turn.tools}
            canRewindChat={canRewindChat}
            rewindBlocked={rewindBlocked}
            forkBlocked={forkBlocked}
            onRewind={onRewind}
            onForkFrom={onForkFrom}
          />
        ) : null}
      </div>
    </section>
  )
}

type TurnFooterProps = {
  prompt: UserItem
  tools: Array<ToolItem>
  canRewindChat: boolean
  rewindBlocked: string | null
  forkBlocked: string | null
  onRewind?: (item: UserItem) => void
  onForkFrom?: (itemId: string) => void
}

const TurnFooter = ({
  prompt,
  tools,
  canRewindChat,
  rewindBlocked,
  forkBlocked,
  onRewind,
  onForkFrom
}: TurnFooterProps) => {
  const { t } = useLingui()

  const cost = prompt.turn?.costUsd ?? null
  const totals = lineTotals(tools)
  if (cost === null && totals === null && !onRewind && !onForkFrom) return null

  const rewindHint = !canRewindChat
    ? t`Restore files to before this prompt`
    : snapshotRefOf(prompt.fileSnapshot)
      ? t`Rewind and restore files`
      : t`Rewind`
  return (
    <div className='flex h-6 items-center gap-3 font-mono text-[11.5px] text-muted-foreground tabular-nums'>
      {cost === null ? null : <span>{formatCost(cost)}</span>}
      {totals === null ? null : (
        <span>
          <span className='text-git-added'>+{totals.added}</span>{' '}
          <span className='text-git-deleted'>−{totals.removed}</span>
        </span>
      )}
      {onForkFrom ? (
        <FooterAction hint={t`Fork from here`} blocked={forkBlocked} onClick={() => onForkFrom(prompt.id)}>
          <GitForkIcon />
          <Trans>Fork</Trans>
        </FooterAction>
      ) : null}
      {onRewind ? (
        <FooterAction hint={rewindHint} blocked={rewindBlocked} onClick={() => onRewind(prompt)}>
          <Undo2Icon />
          {canRewindChat ? <Trans>Rewind</Trans> : <Trans>Restore files</Trans>}
        </FooterAction>
      ) : null}
    </div>
  )
}

type FooterActionProps = { hint: string; blocked: string | null; onClick: () => void; children: ReactNode }

const FooterAction = ({ hint, blocked, onClick, children }: FooterActionProps) => (
  <IconTooltip label={blocked ?? hint} side='top'>
    {/* A disabled button fires no pointer events, so the wrapper keeps the tooltip working. */}
    <span className='inline-flex'>
      <button
        type='button'
        disabled={blocked !== null}
        onClick={onClick}
        className='inline-flex h-5 items-center gap-1 rounded px-1 focus-ring hover:bg-raise hover:text-foreground disabled:pointer-events-none disabled:opacity-50 [&>svg]:size-3'
      >
        {children}
      </button>
    </span>
  </IconTooltip>
)

type ChatRowProps = {
  threadId: string
  item: ChatItem
  subThread: SubThread | undefined
  // Linked pull requests whose card sits under this item.
  pullRequests: ReadonlyArray<LinkedPullRequest> | undefined
}

// Memoized so a streaming flush re-renders only the row whose item changed.
const ChatRow = memo((props: ChatRowProps) => {
  const { pullRequests } = props
  const row = (
    <div data-find-id={props.item.id} className='contents'>
      <ChatRowItem {...props} />
    </div>
  )
  if (!pullRequests) return row
  return (
    <>
      {row}
      <PrCards pullRequests={pullRequests} />
    </>
  )
})

ChatRow.displayName = 'ChatRow'

const ChatRowItem = ({ threadId, item, subThread }: ChatRowProps) => {
  switch (item.kind) {
    case 'subThread':
      return subThread ? <SubThreadCard threadId={threadId} subThread={subThread} /> : null
    case 'user':
      return null
    case 'notice':
      if (item.action?.kind === 'switchBack') return <SwitchNotice threadId={threadId} item={item} />
      if (item.action?.kind === 'projectFolder') return <WorktreeNotice threadId={threadId} item={item} />
      return item.action || item.conflicts ? (
        <ComputeNotice threadId={threadId} item={item} />
      ) : (
        <ChatItemView item={item} />
      )
    case 'assistant':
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
    case 'threadQuestion':
      return <ThreadQuestionCard threadId={threadId} item={item} />
    case 'threadHandoff':
      return <ThreadHandoffCard threadId={threadId} item={item} />
    case 'automationProposal':
      return <AutomationProposalCard threadId={threadId} item={item} />
  }
}

type WorkFoldProps = {
  durationMs: number | null
  tools: Array<ToolItem>
  itemIds: ReadonlyArray<string>
  children: ReactNode
}

const WorkFold = ({ durationMs, tools, itemIds, children }: WorkFoldProps) => {
  useLinguiContext()
  const revealAt = useRevealAt(itemIds)

  const [isOpen, setOpen] = useRevealable(false, true, revealAt)

  return (
    <div className='flex flex-col gap-1.5'>
      <button
        type='button'
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
        className='flex max-w-full min-w-0 items-center gap-1.5 self-start rounded text-left font-mono text-[12px] text-muted-foreground focus-ring hover:text-foreground'
      >
        <ChevronRightIcon className={cn('size-3 shrink-0 transition-transform', isOpen && 'rotate-90')} />
        <span className='truncate'>
          {workedSummary(durationMs === null ? null : formatDuration(durationMs), tools)}
        </span>
      </button>
      {isOpen ? <div className='ml-1.5 flex flex-col gap-2 border-l border-line pl-3'>{children}</div> : null}
    </div>
  )
}

type WorkingIndicatorProps = { startedAt: number; isRestoring?: boolean; className?: string }

export const WorkingIndicator = ({ startedAt, isRestoring = false, className }: WorkingIndicatorProps) => {
  const now = useNow(true)
  const stopKeys = useCommandKeys('thread.stop')

  const elapsed = formatTimer(now - startedAt)
  const shortcut = stopKeys === null ? null : formatCombo(stopKeys)
  return (
    <div className={cn('flex items-center gap-2 font-mono text-[12px]', className)} role='status'>
      <StatusRing state='working' className='size-3.5' />
      <span className='text-signal tabular-nums'>
        {isRestoring ? <Trans>Bringing the worktree back · {elapsed}</Trans> : <Trans>Working · {elapsed}</Trans>}
      </span>
      {shortcut === null ? null : (
        <span className='text-muted-foreground'>
          <Trans>{shortcut} to stop</Trans>
        </span>
      )}
    </div>
  )
}
