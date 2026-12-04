import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { ChevronDownIcon } from 'lucide-react'
import { useState } from 'react'

import { Composer } from '@/features/sessions/components/composer'
import { startSession } from '@/features/sessions/utils'
import { useSettings } from '@/features/settings/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import { findProject, useActiveProject } from '@/features/workspace/utils'
import type { AgentKind } from '@/lib/ipc'

export const Route = createFileRoute('/')({ component: Page })

function Page() {
  const navigate = useNavigate()

  const draft = useWorkspace((state) => state.draftProject)
  const projects = useWorkspace((state) => state.projects)
  const setPaletteOpen = useWorkspace((state) => state.setPaletteOpen)
  const defaultAgent = useSettings((state) => state.defaultAgent)
  const activeProject = useActiveProject()

  const [agent, setAgent] = useState<AgentKind>(defaultAgent)

  const handleSend = (prompt: string) => {
    const session = startSession(project?.id ?? null, agent, prompt)
    void navigate({ to: '/sessions/$sessionId', params: { sessionId: session.id } })
  }

  const project = draft === NO_PROJECT ? null : draft === null ? activeProject : findProject(projects, draft)
  return (
    <div className="flex h-full flex-col items-center justify-center px-6 pb-[12vh]">
      <div className="flex w-full max-w-2xl flex-col gap-5">
        <h1 className="text-center text-xl leading-9 font-medium tracking-tight text-balance text-muted-foreground">
          What should we build {project ? 'in ' : null}
          <button
            type="button"
            title="Change project (⌘N)"
            onClick={() => setPaletteOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md px-1 align-bottom text-foreground hover:bg-accent"
          >
            {project ? <ProjectAvatar project={project} size="md" /> : null}
            <span className="font-semibold">{project ? project.name : 'without a project'}</span>
            <ChevronDownIcon className="size-4 text-muted-foreground" />
          </button>
          <span>?</span>
        </h1>
        <Composer agent={agent} isRunning={false} autoFocus onAgentChange={setAgent} onSend={handleSend} />
        {project ? null : (
          <p className="text-center text-xs text-muted-foreground">
            The agent works in an empty scratch folder made for this session.
          </p>
        )}
      </div>
    </div>
  )
}
