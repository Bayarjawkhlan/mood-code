import type { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { isSignedIn } from '@/features/models/utils'
import { choiceProvider, defaultChoice, deleteThread } from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Thread, ThreadHelper } from '@/features/workspace/types'
import type { AgentKind, ProviderInstance } from '@/lib/ipc'
import { ipc } from '@/lib/ipc'
import { READ_ONLY_AGENTS } from './constants'
import { withReviews } from './facts'
import { changeJob, threadsNow } from './now'
import type { JobReason } from './types'

export const canBeReadOnly = (kind: AgentKind) => READ_ONLY_AGENTS.some((able) => able === kind)

type Reviewers = { builder: ModelChoice | null; picked: ModelChoice | null }

type Known = Pick<ReturnType<typeof useProviders.getState>, 'instances' | 'statuses'>

const whyNot = (
  { instanceId }: ModelChoice,
  { builder }: Reviewers,
  { instances, statuses }: Known
): Extract<JobReason, { kind: 'noReviewer' }>['why'] | null => {
  const instance = instances.find(({ id }) => id === instanceId)
  if (!instance?.enabled) return 'gone'
  if (!canBeReadOnly(instance.kind)) return 'canWrite'
  // The builder's account has just done the work, whatever its status says.
  const isReady = instanceId === builder?.instanceId || !statuses[instanceId] || isSignedIn(statuses[instanceId])
  return isReady ? null : 'signedOut'
}

// The user's pick, then the builder's own account and model. An account nobody picked would spend a limit they may need.
export const reviewersFor = (who: Reviewers, known: Known): Array<ModelChoice> => {
  const { picked, builder } = who
  const others = builder && builder.instanceId !== picked?.instanceId ? [builder] : []
  return [...(picked ? [picked] : []), ...others].filter((choice) => whyNot(choice, who, known) === null)
}

export const noReviewer = (who: Reviewers, known: Known): JobReason => {
  const choice = who.picked ?? who.builder
  return {
    kind: 'noReviewer',
    why: (choice && whyNot(choice, who, known)) ?? 'gone',
    by: known.instances.find(({ id }) => id === choice?.instanceId)?.displayName ?? ''
  }
}

export const usualChoice = (instance: ProviderInstance): ModelChoice => ({
  ...defaultChoice(instance.kind),
  instanceId: instance.id
})

type HelperInput = {
  helper: ThreadHelper
  title: string
  choice: ModelChoice
  folder: string
}

// It works in a folder of its own and only reads the project's, so no settings, hooks or tools that lie in the project
// (where the agent it judges can write) reach it.
export const addHelperThread = async ({ helper, title, choice, folder }: HelperInput): Promise<Thread> => {
  const id = newId()
  const scratchPath = await ipc.scratchDir(id)
  const now = Date.now()
  const thread: Thread = {
    id,
    projectId: null,
    scratchPath,
    title,
    agent: choiceProvider(choice),
    externalId: null,
    pendingStart: null,
    createdAt: now,
    updatedAt: now,
    settledAt: null,
    snoozedUntil: null,
    pinnedAt: null,
    archivedAt: null,
    turnStartedAt: null,
    lastTurnEndedAt: null,
    lastTurnDurationMs: null,
    lastTurnStatus: null,
    choice: { ...choice, access: 'supervised', ultracode: false },
    extraDirs: [folder],
    helper,
    queue: [],
    unread: false,
    items: [],
    subThreads: []
  }
  useWorkspace.getState().addThread(thread)
  return thread
}

const keepSpent = (jobId: string, reader: Thread) =>
  changeJob(jobId, (job) => {
    const { tokens, costUsd } = withReviews({ tokens: null, costUsd: null }, [reader], job.readSpent)
    return { ...job, readSpent: { tokens: tokens ?? 0, costUsd: costUsd ?? 0 } }
  })

export const dropHelperThreads = (isGone: (thread: Thread & { helper: ThreadHelper }) => boolean) => {
  for (const thread of threadsNow()) {
    const { helper } = thread
    if (!helper || !isGone({ ...thread, helper })) continue
    if (helper.role === 'review' && helper.jobId !== null) keepSpent(helper.jobId, thread)
    deleteThread(thread.id)
  }
}
