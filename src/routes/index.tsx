import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { ChevronDownIcon } from 'lucide-react'
import { useState } from 'react'

import type { ComposerSubmission } from '@/features/composer/types'
import { useAccounts } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { SessionComposer } from '@/features/sessions/components/session-composer'
import { newSessionChoice, startSession, useSessionNavigator } from '@/features/sessions/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import { findProject, useActiveProject } from '@/features/workspace/utils'

export const Route = createFileRoute('/')({ component: Page })

function Page() {
  const navigate = useNavigate()

  const draft = useWorkspace((state) => state.draftProject)
  const projects = useWorkspace((state) => state.projects)
  const setPaletteOpen = useWorkspace((state) => state.setPaletteOpen)
  const lastChoice = useAccounts((state) => state.lastChoice)
  const activeProject = useActiveProject()

  const [picked, setPicked] = useState<ModelChoice | null>(null)

  useSessionNavigator()

  const handleChoiceChange = (choice: ModelChoice) => {
    setPicked(choice)
    useAccounts.getState().setLastChoice(choice)
  }

  const handleSubmit = (submission: ComposerSubmission) => {
    const session = startSession(project?.id ?? null, choice, submission)
    void navigate({ to: '/sessions/$sessionId', params: { sessionId: session.id } })
    return true
  }

  const project = draft === NO_PROJECT ? null : draft === null ? activeProject : findProject(projects, draft)
  const choice = picked ?? lastChoice ?? newSessionChoice()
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
        <SessionComposer
          autoFocus
          choice={choice}
          projectPath={project?.path ?? null}
          onChoiceChange={handleChoiceChange}
          onSubmit={handleSubmit}
        />
        {project ? null : (
          <p className="text-center text-xs text-muted-foreground">
            The agent works in an empty scratch folder made for this session.
          </p>
        )}
      </div>
    </div>
  )
}
