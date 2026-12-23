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

export const canBeReadOnly = (kind: AgentKind) => READ_ONLY_AGENTS.some((able) => able === kind)

type Reviewers = { builderId: string | null; preferred: ModelChoice | null }

type Known = Pick<ReturnType<typeof useProviders.getState>, 'instances' | 'statuses'>

// Who could review, the best first: the recipe's own pick, then another provider than the builder's, then the builder's.
export const reviewersFor = (
  { builderId, preferred }: Reviewers,
  { instances, statuses }: Known,
  choiceOf: (instance: ProviderInstance) => ModelChoice = usualChoice
): Array<ModelChoice> => {
  // The builder's account has just done the work, whatever its status says.
  const able = instances.filter(
    ({ id, kind, enabled }) =>
      enabled && canBeReadOnly(kind) && (id === builderId || statuses[id] === undefined || isSignedIn(statuses[id]))
  )
  const builderKind = instances.find(({ id }) => id === builderId)?.kind
  // A small local model is a poor judge, so it comes last unless the user picked it.
  const rank = ({ id, kind }: ProviderInstance) =>
    id === preferred?.instanceId ? 0 : kind === 'ollama' ? 4 : kind !== builderKind ? 1 : id !== builderId ? 2 : 3
  return able
    .toSorted((a, b) => rank(a) - rank(b))
    .map((instance) => (preferred && instance.id === preferred.instanceId ? preferred : choiceOf(instance)))
}

// Accounts that could review if they were signed in.
export const signedOutReviewers = ({ instances, statuses }: Known): Array<string> =>
  instances.flatMap(({ id, kind, enabled, displayName }) =>
    enabled && canBeReadOnly(kind) && statuses[id] !== undefined && !isSignedIn(statuses[id]) ? [displayName] : []
  )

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
