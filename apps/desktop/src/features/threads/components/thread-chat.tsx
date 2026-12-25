import { Trans, useLingui } from '@lingui/react/macro'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import type { ComposerHandle, ComposerSubmission } from '@/features/composer/types'
import { EnvironmentNotice } from '@/features/environments/components/environment-notice'
import { useEnvironment } from '@/features/environments/store'
import { isConnected, useRemoteThread } from '@/features/environments/utils'
import { isReadOnlyJob, useJobs } from '@/features/jobs/store'
import { useCapabilities, useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { useNewThread } from '@/features/new-thread/store'
import { AutoCloseNotice } from '@/features/orchestration/components/auto-close'
import { HeldReports } from '@/features/orchestration/components/held-reports'
import { SubThreadDock } from '@/features/orchestration/components/sub-thread-dock'
import { KeepPlaceContext, keepPlace } from '@/features/previews/keep-place'
import type { KeepPlace } from '@/features/previews/keep-place'
import { useSettings } from '@/features/settings/store'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { UserItem } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { LEDGER_COLUMN } from '../constants'
import { openingTop, rememberPlace } from '../open-at'
import { FindChatContext } from '../reveal'
import { endScrollJump, isInJump, isStuckAfterScroll, scrollToTop } from '../stick'
import { useHasPendingRequest, useRewind } from '../store'
import {
  changeChoice,
  changeRunsOn,
  defaultChoice,
  itemsOfTurns,
  mayReturnToComposer,
  moveQueued,
  promptHistory,
  refusesSharedRewind,
  removeQueued,
  restoreFilesToPrompt,
  rewindToPrompt,
  sendQueuedNow,
  stopTurn,
  submitPrompt,
  toComposerImages,
  updateQueued,
  useForkThread,
  useThreadField
} from '../utils'
import { ChatTranscript, WorkingIndicator } from './chat-transcript'
import { LimitNotice } from './limit-notice'
import { ParkedNotice } from './parked-notice'
import { PromptQueue } from './prompt-queue'
import { PromptRail } from './prompt-rail'
import { RequestPanel } from './request-panel'
import { RewindDialog } from './rewind-dialog'
import { SwitchBackChip } from './switch-back-chip'
import { ThreadComposer } from './thread-composer'
import { ThreadFind } from './thread-find'

// A `card` is a schedule run's run card or a bot's chat: no header, no forks and no side questions.
type ThreadChatProps = {
  threadId: string
  autoFocus: boolean
  layout?: 'split' | 'card'
  placeholder?: string
  turnFilter?: (prompt: UserItem | null) => boolean
  promptHeader?: (prompt: UserItem) => ReactNode
}

export const ThreadChat = ({
  threadId,
  autoFocus,
  layout = 'split',
  placeholder,
  turnFilter,
  promptHeader
}: ThreadChatProps) => {
  const { t } = useLingui()
  const items = useThreadField(threadId, 'items')
  const subThreads = useThreadField(threadId, 'subThreads')
  const queue = useThreadField(threadId, 'queue')
  const bot = useThreadField(threadId, 'bot')
  const agent = useThreadField(threadId, 'agent')
  const savedChoice = useThreadField(threadId, 'choice') ?? null
  const turnStartedAt = useThreadField(threadId, 'turnStartedAt') ?? null
  const projectId = useThreadField(threadId, 'projectId') ?? null
  const environmentId = useThreadField(threadId, 'environmentId')
  const runsOn = useThreadField(threadId, 'runsOn') ?? null
  const environment = useEnvironment(environmentId)
  // A remote thread's folder is on the other computer, so nothing here may read it.
  const worktreePath = useThreadField(threadId, 'worktree')?.path ?? null
  const removedWorktree = useThreadField(threadId, 'removedWorktree')
  const hasWorktree = useThreadField(threadId, 'worktree') !== undefined || removedWorktree !== undefined
  const projectPath = useWorkspace((state) =>
    environmentId === undefined
      ? (worktreePath ?? state.projects.find((project) => project.id === projectId)?.path ?? null)
      : null
  )
  const askedId = useThreadField(threadId, 'asks')?.projectId
  const isReader = useJobs(() => isReadOnlyJob(threadId))
  const askedName = useWorkspace((state) => state.projects.find((project) => project.id === askedId)?.name)
  const openNewThread = useNewThread((state) => state.open)
  const capabilities = useCapabilities(agent)
  const canRewindChat = capabilities?.rewind === true
  const hasRequest = useHasPendingRequest(threadId)
  const fork = useForkThread(threadId)
  const rewindRequest = useRewind((state) => (state.request?.threadId === threadId ? state.request : null))
  const openRewind = useRewind((state) => state.open)
  const closeRewind = useRewind((state) => state.close)
  useRemoteThread(threadId, environmentId)

  const composerRef = useRef<ComposerHandle>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const foldAnchor = useRef<number | null>(null)
  const hadRequest = useRef(hasRequest)

  // Before the effect below, which follows the end unless this leaves it.
  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const top = openingTop(threadId, element, useSettings.getState().openThreadAt)
    const isAbove = top !== null && top < element.scrollHeight - element.clientHeight - 1
    if (isAbove) scrollToTop(element, top, 'instant')
    stickToBottom.current = !isAbove
    return () => {
      rememberPlace(threadId, element, stickToBottom.current)
      endScrollJump(element)
    }
  }, [threadId])

  const shownItems = useMemo(() => (items ? itemsOfTurns(items, turnFilter) : []), [items, turnFilter])
  const lastItem = items?.at(-1)
  const scrollSignal = `${items?.length}:${lastItem?.kind === 'assistant' ? lastItem.text.length : 0}`
  useEffect(() => {
    const element = scrollRef.current
    if (element && stickToBottom.current && !isInJump(element)) element.scrollTop = element.scrollHeight
  }, [scrollSignal])

  // A finished turn folds the work above its reply; unless the view follows the bottom, keep the reply in place.
  useEffect(
    () =>
      useWorkspace.subscribe((state, previous) => {
        const element = scrollRef.current
        const before = previous.threads.find((thread) => thread.id === threadId)
        const after = state.threads.find((thread) => thread.id === threadId)
        if (!element || (before?.turnStartedAt ?? null) === null || after?.turnStartedAt !== null) return
        foldAnchor.current = element.scrollHeight - element.scrollTop
      }),
    [threadId]
  )

  useLayoutEffect(() => {
    const element = scrollRef.current
    const anchor = foldAnchor.current
    foldAnchor.current = null
    if (element && anchor !== null && !stickToBottom.current) element.scrollTop = element.scrollHeight - anchor
  }, [turnStartedAt])

  // The answered panel unmounts with focus inside it; the composer that comes back takes it.
  useEffect(() => {
    if (hadRequest.current && !hasRequest && document.activeElement === document.body) composerRef.current?.focus()
    hadRequest.current = hasRequest
  }, [hasRequest])

  const handleScroll = () => {
    const element = scrollRef.current
    if (!element) return
    stickToBottom.current = isStuckAfterScroll(element)
  }

  const handleKeepPlace = useCallback<KeepPlace>(
    (block, change) => keepPlace(scrollRef.current, stickToBottom.current, block, change),
    []
  )

  const handleJump = () => {
    stickToBottom.current = false
  }

  const handleSubmit = (submission: ComposerSubmission, isOtherWay: boolean) => {
    stickToBottom.current = true
    if (scrollRef.current) endScrollJump(scrollRef.current)
    const sendsNow = useSettings.getState().enterWhileWorking === 'now'
    return submitPrompt(threadId, submission, sendsNow !== isOtherWay)
  }

  const handleRewindConfirm = async (restoreFiles: boolean) => {
    const request = rewindRequest
    closeRewind()
    if (!request) return
    if (!canRewindChat) {
      await restoreFilesToPrompt(threadId, request.itemId)
      return
    }
    const prompt = await rewindToPrompt(threadId, request.itemId, restoreFiles)
    if (prompt) composerRef.current?.setText(prompt.text, toComposerImages(prompt))
  }

  const handleRewind = useCallback(
    (item: UserItem) => {
      if (!refusesSharedRewind(threadId)) openRewind({ threadId, itemId: item.id, isStart: false })
    },
    [openRewind, threadId]
  )

  // Stable, so the memoized transcript rows skip re-rendering while a reply streams.
  const handleForkFrom = useCallback((itemId: string) => void fork(itemId), [fork])

  const handleStartNewThread = (choice: ModelChoice) => {
    useProviders.getState().setLastChoice(choice)
    openNewThread(projectId ?? NO_PROJECT)
  }

  if (!items || !subThreads || !queue || !agent) {
    return (
      <div className='flex h-full items-center justify-center text-sm text-muted-foreground'>
        <Trans>Thread not found.</Trans>
      </div>
    )
  }

  const isRunning = turnStartedAt !== null
  const isCard = layout === 'card'
  const isRemote = environmentId !== undefined
  const rewindItem = rewindRequest ? items.find((item) => item.id === rewindRequest.itemId) : undefined
  const isOffline = isRemote && !isConnected(environment?.status)
  return (
    <div className='@container relative flex h-full flex-col'>
      <div data-find-chat={threadId} className='group/chat relative min-h-0 flex-1'>
        <div
          ref={scrollRef}
          data-chat-scroller
          onScroll={handleScroll}
          className='h-full [scrollbar-gutter:stable_both-edges] overflow-y-auto'
        >
          <div className={cn(LEDGER_COLUMN, 'flex flex-col pt-5 pb-6')}>
            <KeepPlaceContext value={handleKeepPlace}>
              <FindChatContext value={threadId}>
                <ChatTranscript
                  threadId={threadId}
                  items={items}
                  subThreads={subThreads}
                  isRunning={isRunning}
                  canRewindChat={canRewindChat}
                  onRewind={!isRemote && runsOn === null ? handleRewind : undefined}
                  onForkFrom={
                    capabilities?.fork && !isRemote && !isCard && runsOn === null ? handleForkFrom : undefined
                  }
                  turnFilter={turnFilter}
                  promptHeader={promptHeader}
                />
              </FindChatContext>
            </KeepPlaceContext>
            {turnStartedAt !== null ? (
              <WorkingIndicator
                startedAt={turnStartedAt}
                isRestoring={removedWorktree !== undefined}
                className='mt-4 ml-[52px]'
              />
            ) : null}
          </div>
        </div>
        <PromptRail chatId={threadId} items={shownItems} scrollRef={scrollRef} onJump={handleJump} />
        <ThreadFind
          chatId={threadId}
          threadId={threadId}
          items={shownItems}
          subThreads={subThreads}
          scrollRef={scrollRef}
          hasRail
          onJump={handleJump}
        />
      </div>
      <div className='shrink-0 border-t border-line'>
        <div className={cn(LEDGER_COLUMN, 'flex flex-col pt-2 empty:hidden')}>
          {isRemote ? null : <LimitNotice threadId={threadId} />}
          {isRemote ? null : <SwitchBackChip threadId={threadId} />}
          <ParkedNotice threadId={threadId} />
          {isRemote ? null : <AutoCloseNotice threadId={threadId} />}
          {isRemote ? null : <SubThreadDock threadId={threadId} />}
          {isRemote ? null : <HeldReports threadId={threadId} />}
          <PromptQueue
            queue={queue}
            isRunning={isRunning}
            onEdit={(item, text) => updateQueued(threadId, item, text)}
            onRemove={(itemId) => removeQueued(threadId, itemId)}
            onMove={(itemId, beforeId) => moveQueued(threadId, itemId, beforeId)}
            onSendNow={(itemId) => sendQueuedNow(threadId, itemId)}
          />
          {isOffline ? <EnvironmentNotice environmentId={environmentId} /> : null}
          {isOffline ? null : (
            <RequestPanel threadId={threadId} isRunning={isRunning} onStop={() => stopTurn(threadId)} />
          )}
        </div>
        <ThreadComposer
          composerRef={composerRef}
          columnClassName={LEDGER_COLUMN}
          isHidden={hasRequest || isOffline}
          autoFocus={autoFocus}
          choice={savedChoice ?? defaultChoice(agent)}
          projectPath={projectPath}
          isRunning={isRunning}
          threadId={threadId}
          history={promptHistory(bot, items)}
          threadProvider={agent}
          environmentId={environmentId}
          hasSideQuestion={!isCard && askedId === undefined}
          isReadOnly={askedId !== undefined || isReader}
          placeholder={
            placeholder ??
            (askedName === undefined ? undefined : t`Ask more about ${askedName}. The agent here can only read.`)
          }
          runsOn={environmentId === undefined && projectId !== null && !hasWorktree ? runsOn : undefined}
          onRunsOnChange={(next) => changeRunsOn(threadId, next)}
          onChoiceChange={(choice) => void changeChoice(threadId, choice)}
          onStartNewThread={handleStartNewThread}
          onSubmit={handleSubmit}
          onStop={() => stopTurn(threadId)}
        />
      </div>
      {rewindRequest && rewindItem?.kind === 'user' ? (
        <RewindDialog
          key={`${rewindRequest.itemId}:${String(rewindRequest.isStart)}`}
          open
          fileSnapshot={rewindItem.fileSnapshot}
          isStart={rewindRequest.isStart}
          canRewindChat={canRewindChat}
          returnsPrompt={mayReturnToComposer(bot, rewindItem)}
          onOpenChange={(open) => {
            if (!open) closeRewind()
          }}
          onConfirm={(restoreFiles) => void handleRewindConfirm(restoreFiles)}
        />
      ) : null}
    </div>
  )
}
