import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'

import { Composer } from '@/features/sessions/components/composer'
import { ChatItemView } from '@/features/sessions/components/chat-items'
import { useWorkspace } from '@/features/workspace/store'

export const Route = createFileRoute('/sessions/$sessionId')({ component: Page })

function Page() {
  const { sessionId } = Route.useParams()

  const session = useWorkspace((state) => state.sessions.find((item) => item.id === sessionId))
  const project = useWorkspace((state) => state.projects.find((item) => item.id === session?.projectId))
  const isRunning = useWorkspace((state) => Boolean(state.runningRuns[sessionId]))
  const setActiveProject = useWorkspace((state) => state.setActiveProject)

  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (session) setActiveProject(session.projectId)
  }, [session?.projectId, setActiveProject])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [session?.items.length])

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

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-9 shrink-0 items-center gap-2 border-b px-4 text-sm">
        <span className="truncate font-medium">{session.title}</span>
        <span className="truncate text-xs text-muted-foreground">{project?.name}</span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-3 px-4 py-4">
          {session.items.map((item) => (
            <ChatItemView key={item.id} item={item} />
          ))}
          {isRunning ? <div className="text-xs text-muted-foreground">Working…</div> : null}
          <div ref={bottomRef} />
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-4">
        <Composer session={session} isRunning={isRunning} />
      </div>
    </div>
  )
}
