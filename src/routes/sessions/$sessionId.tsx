import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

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
  editFromHere,
  forkSession,
  moveQueued,
  promptHistory,
  removeQueued,
  sendQueuedNow,
  sessionChoice,
  stopTurn,
  submitPrompt,
  toComposerImages,
  updateQueued,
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

  const session = useWorkspace((state) => state.sessions.find((item) => item.id === sessionId))
  const projectPath = useWorkspace((state) => {
    const projectId = state.sessions.find((item) => item.id === sessionId)?.projectId
    return state.projects.find((project) => project.id === projectId)?.path ?? null
  })
  const openSession = useWorkspace((state) => state.openSession)
  const setViewingSession = useWorkspace((state) => state.setViewingSession)
  const setDraftProject = useWorkspace((state) => state.setDraftProject)

  const composerRef = useRef<ComposerHandle>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const [editing, setEditing] = useState<UserItem | null>(null)

  useSessionNavigator()

  const exists = session !== undefined
  useEffect(() => {
    if (exists) openSession(sessionId)
  }, [exists, sessionId, openSession])

  useEffect(() => {
    setViewingSession(sessionId)
    stickToBottom.current = true
    return () => setViewingSession(null)
  }, [sessionId, setViewingSession])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event.metaKey || event.shiftKey || event.altKey || event.key !== '.') return
      event.preventDefault()
      stopTurn(sessionId)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [sessionId])

  const lastItem = session?.items.at(-1)
  const scrollSignal = `${sessionId}:${session?.items.length}:${lastItem?.kind === 'assistant' ? lastItem.text.length : 0}`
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

  const handleFork = async (fromItemId: string | null) => {
    const forkId = await forkSession(sessionId, fromItemId)
    if (forkId) void navigate({ to: '/sessions/$sessionId', params: { sessionId: forkId } })
  }

  const handleStartNewSession = (choice: ModelChoice) => {
    useAccounts.getState().setLastChoice(choice)
    setDraftProject(session?.projectId ?? NO_PROJECT)
    void navigate({ to: '/' })
  }

  if (!session) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
        Session not found.
        <Link to="/" className="underline">
          Back
        </Link>
      </div>
    )
  }

  const isRunning = session.turnStartedAt !== null
  return (
    <div className="flex h-full flex-col">
      <SessionHeader session={session} onFork={() => void handleFork(null)} />
      <div ref={scrollRef} onScroll={handleScroll} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-3 px-4 pt-2 pb-6">
          <ChatTranscript
            sessionId={session.id}
            items={session.items}
            subSessions={session.subSessions}
            isRunning={isRunning}
            onEdit={setEditing}
            onForkFrom={(itemId) => void handleFork(itemId)}
          />
          {session.turnStartedAt !== null ? <WorkingIndicator startedAt={session.turnStartedAt} /> : null}
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-4">
        <PromptQueue
          queue={session.queue}
          isRunning={isRunning}
          onEdit={(itemId, text) => updateQueued(session.id, itemId, text)}
          onRemove={(itemId) => removeQueued(session.id, itemId)}
          onMove={(from, to) => moveQueued(session.id, from, to)}
          onSendNow={(itemId) => sendQueuedNow(session.id, itemId)}
        />
        <SessionComposer
          key={session.id}
          composerRef={composerRef}
          autoFocus
          choice={sessionChoice(session)}
          projectPath={projectPath}
          isRunning={isRunning}
          history={promptHistory(session)}
          sessionProvider={session.agent}
          onChoiceChange={(choice) => void changeChoice(session.id, choice)}
          onStartNewSession={handleStartNewSession}
          onSubmit={handleSubmit}
          onStop={() => stopTurn(session.id)}
        />
      </div>
      <EditFromHereDialog
        open={editing !== null}
        revertBlockedReason={editing?.checkpointTurnId ? null : 'This folder is not a git repository'}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
        onConfirm={(revertFiles) => void handleEditConfirm(revertFiles)}
      />
    </div>
  )
}
