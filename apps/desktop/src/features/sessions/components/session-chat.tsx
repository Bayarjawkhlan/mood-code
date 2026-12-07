import { useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'

import type { ComposerHandle, ComposerSubmission } from '@/features/composer/types'
import { useCapabilities, useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { UserItem } from '@/features/workspace/types'
import { useSessionLocation } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'

import { STICK_TO_BOTTOM_PX } from '../constants'
import {
  changeChoice,
  defaultChoice,
  editFromHere,
  forkSession,
  moveQueued,
  promptHistory,
  removeQueued,
  revertBlockedReason,
  sendQueuedNow,
  stopTurn,
  submitPrompt,
  toComposerImages,
  updateQueued,
  useSessionField
} from '../utils'
import { ChatTranscript, WorkingIndicator } from './chat-transcript'
import { EditFromHereDialog } from './edit-from-here-dialog'
import { LimitNotice } from './limit-notice'
import { ParkedNotice } from './parked-notice'
import { PromptQueue } from './prompt-queue'
import { PromptRail } from './prompt-rail'
import { SessionCard } from './session-card'
import { SessionComposer } from './session-composer'
import { SessionHeader } from './session-header'

type SessionChatProps = { sessionId: string; autoFocus: boolean; layout?: 'single' | 'split' | 'embedded' }

export const SessionChat = ({ sessionId, autoFocus, layout = 'single' }: SessionChatProps) => {
  const navigate = useNavigate()

  const items = useSessionField(sessionId, 'items')
  const subSessions = useSessionField(sessionId, 'subSessions')
  const queue = useSessionField(sessionId, 'queue')
  const agent = useSessionField(sessionId, 'agent')
  const savedChoice = useSessionField(sessionId, 'choice') ?? null
  const turnStartedAt = useSessionField(sessionId, 'turnStartedAt') ?? null
  const projectId = useSessionField(sessionId, 'projectId') ?? null
  const projectPath = useWorkspace((state) => state.projects.find((project) => project.id === projectId)?.path ?? null)
  const setDraftProject = useWorkspace((state) => state.setDraftProject)
  const setDraftOpen = useWorkspace((state) => state.setDraftOpen)
  const capabilities = useCapabilities(agent)
  const location = useSessionLocation(sessionId)

  const composerRef = useRef<ComposerHandle>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const [editing, setEditing] = useState<UserItem | null>(null)

  const lastItem = items?.at(-1)
  const scrollSignal = `${items?.length}:${lastItem?.kind === 'assistant' ? lastItem.text.length : 0}`
  useEffect(() => {
    const element = scrollRef.current
    if (element && stickToBottom.current) element.scrollTop = element.scrollHeight
  }, [scrollSignal])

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
    return submitPrompt(sessionId, submission)
  }

  const handleEditConfirm = async (revertFiles: boolean) => {
    const item = editing
    setEditing(null)
    if (!item) return
    const prompt = await editFromHere(sessionId, item.id, revertFiles)
    if (prompt) composerRef.current?.setText(prompt.text, toComposerImages(prompt))
  }

  // Stable, so the memoized transcript rows skip re-rendering while a reply streams.
  const handleFork = useCallback(
    async (fromItemId: string | null) => {
      const forkId = await forkSession(sessionId, fromItemId)
      if (forkId) void navigate({ to: '/sessions/$sessionId', params: { sessionId: forkId } })
    },
    [sessionId, navigate]
  )
  const handleForkFrom = useCallback((itemId: string) => void handleFork(itemId), [handleFork])

  const handleStartNewSession = (choice: ModelChoice) => {
    useProviders.getState().setLastChoice(choice)
    setDraftProject(projectId ?? NO_PROJECT)
    setDraftOpen(true)
    void navigate({ to: '/' })
  }

  if (!items || !subSessions || !queue || !agent) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Session not found.</div>
    )
  }

  const isRunning = turnStartedAt !== null
  const onFork = capabilities?.fork ? () => void handleFork(null) : undefined
  const hasCard = layout === 'single'
  // A lone session gets the floating card when it has room beside the chat; splits and narrow panes get the header.
  return (
    <div className="@container relative flex h-full flex-col">
      <SessionHeader
        sessionId={sessionId}
        subSessions={subSessions}
        showTitle={layout === 'split'}
        className={hasCard ? '@min-[1000px]:hidden' : undefined}
        onFork={onFork}
      />
      {hasCard ? (
        <SessionCard
          sessionId={sessionId}
          location={location}
          subSessions={subSessions}
          onFork={onFork}
          className="absolute top-3 right-4 z-10 hidden @min-[1000px]:flex"
        />
      ) : null}
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className={cn('h-full overflow-y-auto', hasCard && '@min-[1000px]:pt-3 @min-[1000px]:pr-72')}
        >
          <div className="mx-auto flex max-w-(--chat-width) flex-col gap-3 px-4 pt-2 pb-6">
            <ChatTranscript
              sessionId={sessionId}
              items={items}
              subSessions={subSessions}
              isRunning={isRunning}
              onEdit={capabilities?.rewind ? setEditing : undefined}
              onForkFrom={capabilities?.fork ? handleForkFrom : undefined}
            />
            {turnStartedAt !== null ? <WorkingIndicator startedAt={turnStartedAt} /> : null}
          </div>
        </div>
        <PromptRail items={items} scrollRef={scrollRef} onJump={handleJump} />
      </div>
      <div className="mx-auto w-full max-w-(--chat-width) shrink-0 px-4 pb-4">
        <LimitNotice sessionId={sessionId} />
        <ParkedNotice sessionId={sessionId} />
        <PromptQueue
          queue={queue}
          isRunning={isRunning}
          onEdit={(item, text) => updateQueued(sessionId, item, text)}
          onRemove={(itemId) => removeQueued(sessionId, itemId)}
          onMove={(itemId, beforeId) => moveQueued(sessionId, itemId, beforeId)}
          onSendNow={(itemId) => sendQueuedNow(sessionId, itemId)}
        />
        <SessionComposer
          composerRef={composerRef}
          autoFocus={autoFocus}
          choice={savedChoice ?? defaultChoice(agent)}
          projectPath={projectPath}
          isRunning={isRunning}
          history={promptHistory(items)}
          sessionProvider={agent}
          onChoiceChange={(choice) => void changeChoice(sessionId, choice)}
          onStartNewSession={handleStartNewSession}
          onSubmit={handleSubmit}
          onStop={() => stopTurn(sessionId)}
        />
      </div>
      <EditFromHereDialog
        open={editing !== null}
        revertBlockedReason={editing ? revertBlockedReason(editing.fileSnapshot) : null}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
        onConfirm={(revertFiles) => void handleEditConfirm(revertFiles)}
      />
    </div>
  )
}
