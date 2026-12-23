import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import type { ModelChoice } from '@/features/models/types'
import { stopTreeAndRequests } from '@/features/orchestration/run-tree'
import { fullPageOfPath } from '@/features/shell/pages'
import { sendPrompt } from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { ProjectId } from '@/features/workspace/types'
import { useJobDialogs } from './dialogs'
import { addHelperThread, dropHelperThreads } from './helpers'
import { errorText, findThread, lastErrorOf } from './now'
import { plannerPrompt } from './prompts'
import { useJobs } from './store'
import type { PlannedJob } from './types'

// "Break down…": a read-only thread splits a goal into jobs. They stay a draft here until the user adds them.

const store = () => useJobs.getState()

type Input = { goal: string; projectId: ProjectId; choice: ModelChoice }

export const startBreakdown = async ({ goal, projectId, choice }: Input) => {
  const project = useWorkspace.getState().projects.find(({ id }) => id === projectId)
  if (!project) return
  dropBreakdown()
  const at = Date.now()
  store().setBreakdown({
    at,
    projectId,
    goal,
    threadId: null,
    problem: null,
    note: '',
    jobs: null
  })
  const isStillWanted = () => store().breakdown?.at === at
  try {
    const thread = await addHelperThread({
      helper: { role: 'plan', jobId: null },
      title: t`Break down`,
      choice,
      folder: project.path
    })
    if (!isStillWanted()) return dropHelperThreads(({ id }) => id === thread.id)
    store().changeBreakdown((breakdown) => ({
      ...breakdown,
      threadId: thread.id
    }))
    sendPrompt(thread.id, {
      text: plannerPrompt(goal, project.path),
      images: [],
      by: 'owner'
    })
  } catch (error) {
    if (isStillWanted())
      store().changeBreakdown((breakdown) => ({
        ...breakdown,
        problem: errorText(error)
      }))
  }
}

export const dropBreakdown = () => {
  const { breakdown, setBreakdown } = store()
  if (!breakdown) return
  const thread = findThread(breakdown.threadId)
  if (thread && thread.turnStartedAt !== null) stopTreeAndRequests(thread.id)
  setBreakdown(null)
  dropHelperThreads(({ id }) => id === breakdown.threadId)
}

export const takePlan = (plan: { note: string; jobs: Array<PlannedJob> }) => {
  store().changeBreakdown((breakdown) => ({
    ...breakdown,
    ...plan,
    problem: null
  }))
  const isShown = fullPageOfPath(window.location.pathname) === 'jobs' && useJobDialogs.getState().breakingDown !== null
  if (!isShown)
    toast.success(t`The jobs are ready to look at`, {
      description: t`Nothing is on the board before you add it.`,
      action: {
        label: t`Open`,
        onClick: () => useJobDialogs.getState().setBreakingDown({ goal: '' })
      }
    })
}

// Called with every refresh: a planner that ended without a list has to say so, or its dialog would wait for ever.
export const watchBreakdown = () => {
  const { breakdown, changeBreakdown } = store()
  if (!breakdown || breakdown.jobs !== null || breakdown.problem !== null || breakdown.threadId === null) return
  const thread = findThread(breakdown.threadId)
  const isOver =
    !thread ||
    (thread.turnStartedAt === null && thread.queue.length === 0 && (thread.lastTurnEndedAt ?? 0) >= breakdown.at)
  if (!isOver) return
  const problem = lastErrorOf(thread) ?? t`The agent ended without a list.`
  changeBreakdown((current) => ({ ...current, problem }))
}

export const newPlannedJob = (wave: number): PlannedJob => ({
  id: newId(),
  isTicked: true,
  title: '',
  description: '',
  doneWhen: [],
  wave,
  files: []
})
