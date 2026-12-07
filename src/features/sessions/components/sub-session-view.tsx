import { Link } from '@tanstack/react-router'

import { useWorkspace } from '@/features/workspace/store'

import { ChatTranscript } from './chat-transcript'
import { SessionHeader } from './session-header'
import { SubSessionStatusBadge } from './sub-session-status'

type SubSessionViewProps = { sessionId: string; subSessionId: string; isSplit: boolean }

export const SubSessionView = ({ sessionId, subSessionId, isSplit }: SubSessionViewProps) => {
  const session = useWorkspace((state) => state.sessions.find((item) => item.id === sessionId))

  const subSession = session?.subSessions.find((sub) => sub.id === subSessionId)
  if (!session || !subSession) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
        {session ? 'This sub-session is gone.' : 'Session not found.'}
        {session ? (
          <Link to="/sessions/$sessionId" params={{ sessionId }} className="underline">
            Back to the chat
          </Link>
        ) : null}
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <SessionHeader
        sessionId={session.id}
        subSessions={session.subSessions}
        subSessionId={subSession.id}
        showTitle={isSplit}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-(--chat-width) flex-col gap-3 px-4 pt-2 pb-6">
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
