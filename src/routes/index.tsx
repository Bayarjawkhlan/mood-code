import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { ChevronDownIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import type { ComposerHandle, ComposerSubmission } from '@/features/composer/types'
import { useIssues } from '@/features/issues/store'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { SessionComposer } from '@/features/sessions/components/session-composer'
import {
  defaultChoice,
  newSessionChoice,
  startSession,
  usableChoice,
  useSessionNavigator
} from '@/features/sessions/utils'
import { useSettings } from '@/features/settings/store'
import { useCommandKeys } from '@/features/shortcuts/store'
import { takeStartupSplit } from '@/features/splits/utils'
import { titleWithKeys } from '@/features/shortcuts/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { useDraftProject } from '@/features/workspace/utils'

export const Route = createFileRoute('/')({
  beforeLoad: ({ preload }) => {
    if (preload) return
    const split = takeStartupSplit()
    if (split?.page?.kind === 'schedules') throw redirect({ to: '/sessions/schedules', replace: true })
    if (split?.page?.kind === 'schedule') {
      throw redirect({
        to: '/sessions/schedules/$scheduleId',
        params: { scheduleId: split.page.scheduleId },
        replace: true
      })
    }
    if (split?.subId) {
      throw redirect({
        to: '/sessions/$sessionId/$subSessionId',
        params: { sessionId: split.sessionId, subSessionId: split.subId },
        replace: true
      })
    }
    if (split) throw redirect({ to: '/sessions/$sessionId', params: { sessionId: split.sessionId }, replace: true })
  },
  component: Page
})

function Page() {
  const navigate = useNavigate()

  const setPaletteOpen = useWorkspace((state) => state.setPaletteOpen)
  const newSessionKeys = useCommandKeys('session.new')
  const lastChoice = useProviders((state) => state.lastChoice)
  const instances = useProviders((state) => state.instances)
  const defaultAccess = useSettings((state) => state.access)
  const defaultAgent = useSettings((state) => state.defaultAgent)
  const draftPrompt = useIssues((state) => state.draftPrompt)
  const project = useDraftProject()

  const composerRef = useRef<ComposerHandle>(null)
  const [picked, setPicked] = useState<ModelChoice | null>(null)

  // Switching projects drops the pick, so a project's own new session defaults apply.
  const projectId = project?.id ?? null
  useEffect(() => {
    setPicked(null)
  }, [projectId])

  // A session started from a GitHub issue opens here with its prompt typed in, not sent, on the default agent.
  useEffect(() => {
    if (!draftPrompt || draftPrompt.projectId !== project?.id) return
    composerRef.current?.setText(draftPrompt.text)
    composerRef.current?.focus()
    setPicked(defaultChoice(defaultAgent))
    useIssues.getState().setDraftPrompt(null)
  }, [draftPrompt, project, defaultAgent])

  useSessionNavigator()

  const handleChoiceChange = (choice: ModelChoice) => {
    setPicked(choice)
    useProviders.getState().setLastChoice(choice)
  }

  const handleSubmit = (submission: ComposerSubmission) => {
    const session = startSession(project?.id ?? null, choice, submission)
    void navigate({ to: '/sessions/$sessionId', params: { sessionId: session.id } })
    return true
  }

  const choice = usableChoice(
    picked ?? project?.sessionDefaults ?? (lastChoice ? { ...lastChoice, access: defaultAccess } : newSessionChoice()),
    instances
  )
  return (
    <div className="flex h-full flex-col items-center justify-center px-6 pb-[12vh]">
      <div className="flex w-full max-w-2xl flex-col gap-5">
        <h1 className="flex flex-wrap items-center justify-center gap-x-1.5 text-center text-xl leading-9 font-medium tracking-tight text-muted-foreground">
          {project ? (
            <>
              <span>What should we build in</span>
              <span className="group/project relative inline-flex max-w-[min(28rem,100%)] min-w-0 items-center">
                <button
                  type="button"
                  title={titleWithKeys('Change project', newSessionKeys)}
                  onClick={() => setPaletteOpen(true)}
                  className="inline-flex min-w-0 items-center gap-1.5 rounded-md pr-0.5 pl-1 text-foreground hover:bg-accent"
                >
                  <ProjectAvatar project={project} size="md" />
                  <span title={project.path} className="truncate font-semibold">
                    {project.name}
                  </span>
                </button>
                <span className="shrink-0">?</span>
                <ChevronDownIcon
                  aria-hidden
                  className="pointer-events-none absolute left-full ml-1 size-3.5 opacity-0 transition-opacity group-focus-within/project:opacity-60 group-hover/project:opacity-60"
                />
              </span>
            </>
          ) : (
            <>
              <span>What should we build?</span>
              <button
                type="button"
                title={titleWithKeys('Change project', newSessionKeys)}
                onClick={() => setPaletteOpen(true)}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[13px] font-medium tracking-normal text-foreground hover:bg-accent"
              >
                <ProjectAvatar project={null} size="sm" />
                No project
                <ChevronDownIcon className="size-3.5 text-muted-foreground" />
              </button>
            </>
          )}
        </h1>
        <SessionComposer
          autoFocus
          composerRef={composerRef}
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
