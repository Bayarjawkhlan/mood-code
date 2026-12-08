import { Trans } from '@lingui/react/macro'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import type { ComposerHandle, ComposerSubmission } from '@/features/composer/types'
import { EnvironmentNotice } from '@/features/environments/components/environment-notice'
import { useEnvironment } from '@/features/environments/store'
import { isConnected, useRemoteThread } from '@/features/environments/utils'
import { useCapabilities, useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { UserItem } from '@/features/workspace/types'
import { useThreadLocation } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'
import { STICK_TO_BOTTOM_PX } from '../constants'
import { useHasPendingRequest } from '../store'
import {
  changeChoice,
  changeRunsOn,
  defaultChoice,
  editFromHere,
  hasRoomForCard,
  moveQueued,
  promptHistory,
  removeQueued,
  sendQueuedNow,
  stopTurn,
  submitPrompt,
  toComposerImages,
  updateQueued,
  useForkThread,
  useThreadField
} from '../utils'
import { ChatTranscript, WorkingIndicator } from './chat-transcript'
import { EditFromHereDialog } from './edit-from-here-dialog'
import { LimitNotice } from './limit-notice'
import { ParkedNotice } from './parked-notice'
import { PromptQueue } from './prompt-queue'
import { PromptRail } from './prompt-rail'
import { RequestPanel } from './request-panel'
import { ThreadCard } from './thread-card'
import { ThreadComposer } from './thread-composer'
import { ThreadHeader } from './thread-header'

type ThreadChatProps = { threadId: string; autoFocus: boolean; layout?: 'single' | 'split' | 'embedded' }

export const ThreadChat = ({ threadId, autoFocus, layout = 'single' }: ThreadChatProps) => {
  const navigate = useNavigate()

  const items = useThreadField(threadId, 'items')
  const subThreads = useThreadField(threadId, 'subThreads')
  const queue = useThreadField(threadId, 'queue')
  const agent = useThreadField(threadId, 'agent')
  const savedChoice = useThreadField(threadId, 'choice') ?? null
  const turnStartedAt = useThreadField(threadId, 'turnStartedAt') ?? null
  const projectId = useThreadField(threadId, 'projectId') ?? null
  const environmentId = useThreadField(threadId, 'environmentId')
  const runsOn = useThreadField(threadId, 'runsOn') ?? null
  const environment = useEnvironment(environmentId)
  // A remote thread's folder is on the other computer, so nothing here may read it.
  const worktreePath = useThreadField(threadId, 'worktree')?.path ?? null
  const hasWorktree = useThreadField(threadId, 'worktree') !== undefined
  const projectPath = useWorkspace((state) =>
    environmentId === undefined
      ? (worktreePath ?? state.projects.find((project) => project.id === projectId)?.path ?? null)
      : null
  )
  const setDraftProject = useWorkspace((state) => state.setDraftProject)
  const setDraftOpen = useWorkspace((state) => state.setDraftOpen)
  const capabilities = useCapabilities(agent)
  const location = useThreadLocation(threadId)
  const hasRequest = useHasPendingRequest(threadId)
  const chatWidth = useSettings((state) => state.chatWidth)
  const interfaceFontSize = useSettings((state) => state.interfaceFontSize)
  const setThreadCardOverflow = useLayout((state) => state.setThreadCardOverflow)
  const fork = useForkThread(threadId)
  useRemoteThread(threadId, environmentId)

  const composerRef = useRef<ComposerHandle>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const [editing, setEditing] = useState<UserItem | null>(null)
  const hadRequest = useRef(hasRequest)
  const rootRef = useRef<HTMLDivElement>(null)
  const [cardFits, setCardFits] = useState<boolean | null>(null)

  const lastItem = items?.at(-1)
  const scrollSignal = `${items?.length}:${lastItem?.kind === 'assistant' ? lastItem.text.length : 0}`
  useEffect(() => {
    const element = scrollRef.current
    if (element && stickToBottom.current) element.scrollTop = element.scrollHeight
  }, [scrollSignal])

  // The answered panel unmounts with focus inside it; the composer that comes back takes it.
  useEffect(() => {
    if (hadRequest.current && !hasRequest && document.activeElement === document.body) composerRef.current?.focus()
    hadRequest.current = hasRequest
  }, [hasRequest])

  const isSingle = layout === 'single'
  const isFound = items !== undefined
  useEffect(() => {
    const element = rootRef.current
    if (!isSingle || !element) return
    const measure = () => {
      const rootStyle = getComputedStyle(document.documentElement)
      const rem = Number.parseFloat(rootStyle.fontSize)
      setCardFits(hasRoomForCard(element.clientWidth, rootStyle.getPropertyValue('--chat-width').trim(), rem))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [isSingle, isFound, chatWidth, interfaceFontSize])

  const isCardOverflowing = isSingle && cardFits === false
  useEffect(() => {
    if (!isCardOverflowing) return
    setThreadCardOverflow(threadId)
    return () => {
      if (useLayout.getState().threadCardOverflow === threadId) setThreadCardOverflow(null)
    }
  }, [isCardOverflowing, threadId, setThreadCardOverflow])

  const handleScroll = () => {
    const element = scrollRef.current
    if (!element) return
    stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < STICK_TO_BOTTOM_PX
  }

  const handleJump = () => {
    stickToBottom.current = false
  }

  const handleSubmit = (submission: ComposerSubmission) => {
    stickToBottom.current = true
    return submitPrompt(threadId, submission)
  }

  const handleEditConfirm = async (revertFiles: boolean) => {
    const item = editing
    setEditing(null)
    if (!item) return
    const prompt = await editFromHere(threadId, item.id, revertFiles)
    if (prompt) composerRef.current?.setText(prompt.text, toComposerImages(prompt))
  }

  // Stable, so the memoized transcript rows skip re-rendering while a reply streams.
  const handleForkFrom = useCallback((itemId: string) => void fork(itemId), [fork])

  const handleStartNewThread = (choice: ModelChoice) => {
    useProviders.getState().setLastChoice(choice)
    setDraftProject(projectId ?? NO_PROJECT)
    setDraftOpen(true)
    void navigate({ to: '/' })
  }

  if (!items || !subThreads || !queue || !agent) {
    return (
      <div className='flex h-full items-center justify-center text-sm text-muted-foreground'>
        <Trans>Thread not found.</Trans>
      </div>
    )
  }

  const isRunning = turnStartedAt !== null
  const isRemote = environmentId !== undefined
  const isOffline = isRemote && !isConnected(environment?.status)
  const onFork = capabilities?.fork && !isRemote ? () => void fork(null) : undefined
  // A lone thread gets the floating card when it has room beside the chat, else the top bar opens it as a popover;
  // splits and embedded chats get the header. The column narrows on both sides so it stays centred beside the card.
  const hasCard = isSingle && cardFits === true
  const column = cn(
    'mx-auto w-full max-w-(--chat-width) px-4',
    hasCard && 'max-w-[min(var(--chat-width),calc(100cqw-36rem))]'
  )
  return (
    <div ref={rootRef} className='@container relative flex h-full flex-col'>
      {isSingle ? null : (
        <ThreadHeader threadId={threadId} subThreads={subThreads} showTitle={layout === 'split'} onFork={onFork} />
      )}
      {hasCard ? (
        <ThreadCard
          threadId={threadId}
          location={location}
          subThreads={subThreads}
          onFork={onFork}
          className='absolute top-3 right-4 z-10'
        />
      ) : null}
      <div className='relative min-h-0 flex-1'>
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className={cn('h-full [scrollbar-gutter:stable_both-edges] overflow-y-auto', isSingle && 'pt-3')}
        >
          <div className={cn(column, 'flex flex-col gap-3 pt-2 pb-6')}>
            <ChatTranscript
              threadId={threadId}
              items={items}
              subThreads={subThreads}
              isRunning={isRunning}
              onEdit={capabilities?.rewind && !isRemote && runsOn === null ? setEditing : undefined}
              onForkFrom={capabilities?.fork && !isRemote && runsOn === null ? handleForkFrom : undefined}
            />
            {turnStartedAt !== null ? <WorkingIndicator startedAt={turnStartedAt} /> : null}
          </div>
        </div>
        <PromptRail items={items} scrollRef={scrollRef} onJump={handleJump} />
      </div>
      <div className={cn(column, 'shrink-0 pb-4')}>
        {isRemote ? null : <LimitNotice threadId={threadId} />}
        <ParkedNotice threadId={threadId} />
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
        <ThreadComposer
          composerRef={composerRef}
          isHidden={hasRequest || isOffline}
          autoFocus={autoFocus}
          choice={savedChoice ?? defaultChoice(agent)}
          projectId={projectId}
          projectPath={projectPath}
          isRunning={isRunning}
          threadId={threadId}
          history={promptHistory(items)}
          threadProvider={agent}
          environmentId={environmentId}
          runsOn={environmentId === undefined && projectId !== null && !hasWorktree ? runsOn : undefined}
          onRunsOnChange={(next) => changeRunsOn(threadId, next)}
          onChoiceChange={(choice) => void changeChoice(threadId, choice)}
          onStartNewThread={handleStartNewThread}
          onSubmit={handleSubmit}
          onStop={() => stopTurn(threadId)}
        />
      </div>
      <EditFromHereDialog
        open={editing !== null}
        fileSnapshot={editing?.fileSnapshot ?? null}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
        onConfirm={(revertFiles) => void handleEditConfirm(revertFiles)}
      />
    </div>
  )
}
