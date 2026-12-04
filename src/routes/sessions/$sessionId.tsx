import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'

import type { ComposerHandle, ComposerSubmission } from '@/features/composer/types'
import { useAccounts } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { ChatTranscript, WorkingIndicator } from '@/features/sessions/components/chat-transcript'
import { EditFromHereDialog } from '@/features/sessions/components/edit-from-here-dialog'
import { PromptQueue } from '@/features/sessions/components/prompt-queue'
import { SessionComposer } from '@/features/sessions/components/session-composer'
import { SessionHeader } from '@/features/sessions/components/session-header'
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
  useSessionField,
  useSessionNavigator
} from '@/features/sessions/utils'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { UserItem } from '@/features/workspace/types'

export const Route = createFileRoute('/sessions/$sessionId')({ component: Page })

const STICK_TO_BOTTOM_PX = 80

function Page() {
  const { sessionId } = Route.useParams()
  const navigate = useNavigate()

  const items = useSessionField(sessionId, 'items')
  const subSessions = useSessionField(sessionId, 'subSessions')
  const queue = useSessionField(sessionId, 'queue')
  const agent = useSessionField(sessionId, 'agent')
  const savedChoice = useSessionField(sessionId, 'choice') ?? null
  const turnStartedAt = useSessionField(sessionId, 'turnStartedAt') ?? null
  const projectId = useSessionField(sessionId, 'projectId') ?? null
  const projectPath = useWorkspace((state) => state.projects.find((project) => project.id === projectId)?.path ?? null)
  const openSession = useWorkspace((state) => state.openSession)
  const setViewingSession = useWorkspace((state) => state.setViewingSession)
  const setDraftProject = useWorkspace((state) => state.setDraftProject)

  const composerRef = useRef<ComposerHandle>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const [editing, setEditing] = useState<UserItem | null>(null)

  useSessionNavigator()

  const exists = items !== undefined
  useEffect(() => {
    if (exists) openSession(sessionId)
  }, [exists, sessionId, openSession])

  useEffect(() => {
    setViewingSession(sessionId)
    stickToBottom.current = true
    return () => setViewingSession(null)
  }, [sessionId, setViewingSession])

  const lastItem = items?.at(-1)
  const scrollSignal = `${sessionId}:${items?.length}:${lastItem?.kind === 'assistant' ? lastItem.text.length : 0}`
  useEffect(() => {
    const element = scrollRef.current
    if (element && stickToBottom.current) element.scrollTop = element.scrollHeight
  }, [scrollSignal])

  const handleScroll = () => {
    const element = scrollRef.current
    if (!element) return
    stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < STICK_TO_BOTTOM_PX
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
    useAccounts.getState().setLastChoice(choice)
    setDraftProject(projectId ?? NO_PROJECT)
    void navigate({ to: '/' })
  }

  if (!items || !subSessions || !queue || !agent) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
        Session not found.
        <Link to="/" className="underline">
          Back
        </Link>
      </div>
    )
  }

  const isRunning = turnStartedAt !== null
  return (
    <div className="flex h-full flex-col">
      <SessionHeader sessionId={sessionId} subSessions={subSessions} onFork={() => void handleFork(null)} />
      <div ref={scrollRef} onScroll={handleScroll} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-3 px-4 pt-2 pb-6">
          <ChatTranscript
            sessionId={sessionId}
            items={items}
            subSessions={subSessions}
            isRunning={isRunning}
            onEdit={setEditing}
            onForkFrom={handleForkFrom}
          />
          {turnStartedAt !== null ? <WorkingIndicator startedAt={turnStartedAt} /> : null}
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-4">
        <PromptQueue
          queue={queue}
          isRunning={isRunning}
          onEdit={(item, text) => updateQueued(sessionId, item, text)}
          onRemove={(itemId) => removeQueued(sessionId, itemId)}
          onMove={(itemId, beforeId) => moveQueued(sessionId, itemId, beforeId)}
          onSendNow={(itemId) => sendQueuedNow(sessionId, itemId)}
        />
        <SessionComposer
          key={sessionId}
          composerRef={composerRef}
          autoFocus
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
