import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect } from 'react'

import { ChatTranscript } from '@/features/sessions/components/chat-transcript'
import { SessionHeader } from '@/features/sessions/components/session-header'
import { SubSessionStatusBadge } from '@/features/sessions/components/sub-session-status'
import { useSessionNavigator } from '@/features/sessions/utils'
import { useWorkspace } from '@/features/workspace/store'

export const Route = createFileRoute('/sessions/$sessionId_/$subSessionId')({ component: Page })

function Page() {
  const { sessionId, subSessionId } = Route.useParams()

  const session = useWorkspace((state) => state.sessions.find((item) => item.id === sessionId))
  const openSession = useWorkspace((state) => state.openSession)
  const setViewingSession = useWorkspace((state) => state.setViewingSession)

  useSessionNavigator()

  const exists = session !== undefined
  useEffect(() => {
    if (exists) openSession(sessionId)
  }, [exists, sessionId, openSession])

  useEffect(() => {
    setViewingSession(sessionId)
    return () => setViewingSession(null)
  }, [sessionId, setViewingSession])

  const subSession = session?.subSessions.find((sub) => sub.id === subSessionId)
  if (!session || !subSession) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
        {session ? 'This sub-session is gone.' : 'Session not found.'}
        {session ? (
          <Link to="/sessions/$sessionId" params={{ sessionId }} className="underline">
            Back to the chat
          </Link>
        ) : (
          <Link to="/" className="underline">
            Back
          </Link>
        )}
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <SessionHeader sessionId={session.id} subSessions={session.subSessions} subSessionId={subSession.id} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-3 px-4 pt-2 pb-6">
          <div className="flex flex-col gap-1 border-b pb-3">
            <div className="flex items-center gap-2 text-sm font-medium">
              {subSession.kind === 'side' ? 'Side question' : subSession.title}
              <SubSessionStatusBadge status={subSession.status} />
            </div>
            {subSession.description ? (
              <p className="text-xs whitespace-pre-wrap text-muted-foreground select-text">{subSession.description}</p>
            ) : null}
          </div>
          <ChatTranscript
            sessionId={session.id}
            items={subSession.items}
            subSessions={session.subSessions}
            isRunning={subSession.status === 'running'}
          />
          {subSession.items.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {subSession.status === 'running' ? 'Waiting for the first message…' : 'No messages were reported.'}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  )
}
