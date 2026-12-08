import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import type { ComposerHandle, ComposerSubmission } from '@/features/composer/types'
import { EnvironmentNotice } from '@/features/environments/components/environment-notice'
import { useEnvironment, useEnvironments } from '@/features/environments/store'
import { isConnected, remoteStart, withEnvironment } from '@/features/environments/utils'
import { useIssues } from '@/features/issues/store'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { takeStartupSplit } from '@/features/splits/utils'
import { ThreadComposer } from '@/features/threads/components/thread-composer'
import { defaultChoice, pickNewThreadChoice, startThread, toPrompt, useThreadNavigator } from '@/features/threads/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { useDraftProject } from '@/features/workspace/utils'
import { WorkspacePicker } from '@/features/worktrees/components/workspace-picker'
import type { WorkspaceChoice } from '@/features/worktrees/types'
import { effectiveWorkspace, useBranches } from '@/features/worktrees/utils'
import { useNow } from '@/hooks/use-now'
import { ChevronDownIcon } from 'lucide-react'

const NOW_TICK_MS = 30_000

export const Route = createFileRoute('/')({
  beforeLoad: ({ preload }) => {
    if (preload) return
    const split = takeStartupSplit()
    if (split?.page?.kind === 'inbox') throw redirect({ to: '/threads/inbox', replace: true })
    if (split?.page?.kind === 'schedules') throw redirect({ to: '/threads/schedules', replace: true })
    if (split?.page?.kind === 'schedule') {
      throw redirect({
        to: '/threads/schedules/$scheduleId',
        params: { scheduleId: split.page.scheduleId },
        replace: true
      })
    }
    if (split?.subId) {
      throw redirect({
        to: '/threads/$threadId/$subThreadId',
        params: { threadId: split.threadId, subThreadId: split.subId },
        replace: true
      })
    }
    if (split) throw redirect({ to: '/threads/$threadId', params: { threadId: split.threadId }, replace: true })
  },
  component: Page
})

function Page() {
  const { t } = useLingui()
  const navigate = useNavigate()

  const setPaletteOpen = useWorkspace((state) => state.setPaletteOpen)
  const lastChoice = useProviders((state) => state.lastChoice)
  const instances = useProviders((state) => state.instances)
  const usage = useProviders((state) => state.usage)
  const fallbackInstance = useSettings((state) => state.fallbackInstance)
  const fallbackModel = useSettings((state) => state.fallbackModel)
  const defaultAccess = useSettings((state) => state.access)
  const defaultAgent = useSettings((state) => state.defaultAgent)
  const draftPrompt = useIssues((state) => state.draftPrompt)
  const project = useDraftProject()
  const environmentId = project?.environmentId
  const environments = useEnvironments((state) => state.environments)
  const environment = useEnvironment(environmentId)
  const remoteProviders = useEnvironments((state) => (environmentId ? state.providers[environmentId] : undefined))

  const composerRef = useRef<ComposerHandle>(null)
  const [picked, setPicked] = useState<ModelChoice | null>(null)
  const projectId = project?.id ?? null
  const [pickedFor, setPickedFor] = useState(projectId)
  const [pickedWorkspace, setPickedWorkspace] = useState<WorkspaceChoice | null>(null)
  const isLocalProject = project !== null && environmentId === undefined
  const branches = useBranches(isLocalProject ? project.path : null)
  const pendingDraft = draftPrompt && draftPrompt.projectId === project?.id ? draftPrompt : null
  const [seenDraft, setSeenDraft] = useState<typeof pendingDraft>(null)
  const now = useNow(NOW_TICK_MS)

  // Switching projects drops the pick, so a project's own new thread defaults apply.
  if (projectId !== pickedFor) {
    setPickedFor(projectId)
    setPicked(null)
    setPickedWorkspace(null)
  }

  // A thread started from a GitHub issue opens here with its prompt typed in, not sent, on the default agent.
  if (pendingDraft !== seenDraft) {
    setSeenDraft(pendingDraft)
    if (pendingDraft) setPicked(defaultChoice(defaultAgent))
  }

  useEffect(() => {
    if (!pendingDraft) return
    composerRef.current?.setText(pendingDraft.text)
    composerRef.current?.focus()
    useIssues.getState().setDraftPrompt(null)
  }, [pendingDraft])

  useThreadNavigator()

  const handleChoiceChange = (choice: ModelChoice) => {
    setPicked(choice)
    useProviders.getState().setLastChoice(choice)
  }

  const handleRemoteSubmit = async (remoteProject: Project, submission: ComposerSubmission) => {
    const threadId = await remoteStart(remoteProject, remoteChoice, toPrompt(submission, null))
    if (threadId) void navigate({ to: '/threads/$threadId', params: { threadId } })
    else composerRef.current?.setText(submission.text)
  }

  const handleSubmit = (submission: ComposerSubmission) => {
    if (project && environmentId !== undefined) {
      void handleRemoteSubmit(project, submission)
      return true
    }
    const base = workspace.kind === 'worktree' ? workspace.base : null
    const thread = startThread(project?.id ?? null, choice, submission, base)
    void navigate({ to: '/threads/$threadId', params: { threadId: thread.id } })
    return true
  }

  const { choice, fallback } = pickNewThreadChoice(
    { picked, project, lastChoice, defaultAccess, instances, usage, fallbackInstance, fallbackModel },
    now
  )
  const remoteChoice = picked ?? remoteProviders?.lastChoice ?? null
  const workspace = effectiveWorkspace(pickedWorkspace, isLocalProject ? project : null, branches)
  const isWorktree = workspace.kind === 'worktree'
  const projectName = project ? withEnvironment(project.name, environmentId, environments) : null
  return (
    <div data-drop-zone className='flex h-full flex-col items-center justify-center px-6 pb-[12vh]'>
      <div data-shortcut-context='thread' className='flex w-full max-w-2xl flex-col gap-5'>
        <h1 className='flex flex-wrap items-center justify-center gap-x-1.5 text-center text-xl leading-9 font-medium tracking-tight text-muted-foreground'>
          {project ? (
            <>
              <span>
                <Trans context='home heading, before the project'>What should we build in</Trans>
              </span>
              <span className='group/project relative inline-flex max-w-[min(28rem,100%)] min-w-0 items-center'>
                <IconTooltip label={t`Change project`} command='thread.new'>
                  <button
                    type='button'
                    onClick={() => setPaletteOpen(true)}
                    className='inline-flex min-w-0 items-center gap-1.5 rounded-md pr-0.5 pl-1 text-foreground hover:bg-accent'
                  >
                    <ProjectAvatar project={project} size='md' />
                    <span className='truncate font-semibold'>{projectName}</span>
                  </button>
                </IconTooltip>
                <span className='shrink-0'>
                  <Trans context='home heading, after the project'>?</Trans>
                </span>
                <ChevronDownIcon
                  aria-hidden
                  className='pointer-events-none absolute left-full ml-1 size-3.5 opacity-0 transition-opacity group-focus-within/project:opacity-60 group-hover/project:opacity-60'
                />
              </span>
            </>
          ) : (
            <>
              <span>
                <Trans>What should we build?</Trans>
              </span>
              <IconTooltip label={t`Change project`} command='thread.new'>
                <button
                  type='button'
                  onClick={() => setPaletteOpen(true)}
                  className='inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[13px] font-medium tracking-normal text-foreground hover:bg-accent'
                >
                  <ProjectAvatar project={null} size='sm' />
                  <Trans>No project</Trans>
                  <ChevronDownIcon className='size-3.5 text-muted-foreground' />
                </button>
              </IconTooltip>
            </>
          )}
        </h1>
        {environmentId !== undefined && !isConnected(environment?.status) ? (
          <EnvironmentNotice environmentId={environmentId} />
        ) : environmentId !== undefined ? (
          <ThreadComposer
            autoFocus
            composerRef={composerRef}
            choice={remoteChoice ?? choice}
            projectId={project?.id ?? null}
            projectPath={null}
            environmentId={environmentId}
            onChoiceChange={setPicked}
            onSubmit={handleSubmit}
          />
        ) : (
          <ThreadComposer
            autoFocus
            composerRef={composerRef}
            choice={choice}
            projectId={project?.id ?? null}
            projectPath={project?.path ?? null}
            runsOn={project && !isWorktree ? (project.lastRunsOn ?? null) : undefined}
            onRunsOnChange={(next) => {
              if (project) useWorkspace.getState().updateProject(project.id, { lastRunsOn: next ?? undefined })
            }}
            workspaceSlot={
              project ? (
                <WorkspacePicker
                  root={project.path}
                  branches={branches}
                  value={workspace}
                  onChange={setPickedWorkspace}
                />
              ) : undefined
            }
            onChoiceChange={handleChoiceChange}
            onSubmit={handleSubmit}
          />
        )}
        {fallback && environmentId === undefined ? (
          <p className='text-center text-xs text-muted-foreground'>
            <Trans>The default model’s account is out of usage, so this thread starts on the fallback model.</Trans>
          </p>
        ) : null}
        {project ? null : (
          <p className='text-center text-xs text-muted-foreground'>
            <Trans>The agent works in an empty scratch folder made for this thread.</Trans>
          </p>
        )}
      </div>
    </div>
  )
}
