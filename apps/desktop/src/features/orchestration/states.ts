import type { PendingApproval } from '@/features/threads/types'
import type { Thread, ThreadQuestionItem, ThreadReport } from '@/features/workspace/types'
import type { DependencyState } from '@/lib/ipc'
import { FAILURE_GRACE_MS, MAX_STATE_DETAIL_CHARS } from './constants'
import { childrenOf, clip, isBusy } from './views'

export const openQuestionsOf = (
  threads: ReadonlyArray<Thread>,
  thread: Pick<Thread, 'id' | 'parent'>
): Array<ThreadQuestionItem> => {
  const parent = threads.find((candidate) => candidate.id === thread.parent?.threadId)
  if (!parent) return []
  return parent.items.filter(
    (item): item is ThreadQuestionItem =>
      item.kind === 'threadQuestion' && item.threadId === thread.id && item.answer === null && item.closed === undefined
  )
}

const continuesLater = (thread: Thread) =>
  thread.limit?.resumeAt != null || thread.items.some((item) => item.kind === 'handoff' && item.sendAt !== null)

export const dependencyState = (
  dependency: Thread | undefined,
  threads: ReadonlyArray<Thread>,
  now: number
): DependencyState => {
  if (!dependency || dependency.parent?.blockedBy) return 'failed'
  if (isBusy(dependency) || openQuestionsOf(threads, dependency).length > 0 || continuesLater(dependency))
    return 'pending'
  if (dependency.report) return dependency.report.status === 'completed' ? 'completed' : 'failed'
  switch (dependency.lastTurnStatus) {
    case null:
      return 'pending'
    case 'done':
      // It ended its turn to wait for its own sub-threads, whose results start it again.
      return childrenOf(threads, dependency.id).some(isBusy) ? 'pending' : 'completed'
    case 'failed':
      return now - (dependency.lastTurnEndedAt ?? 0) < FAILURE_GRACE_MS ? 'pending' : 'failed'
    case 'stopped':
      return 'failed'
  }
}

export type WorkerState =
  | { kind: 'approval'; tool: string; detail: string; requestId: string }
  | { kind: 'input'; question: string }
  | { kind: 'asked'; question: string; questionId: string }
  | { kind: 'dependencies'; titles: Array<string> }
  | { kind: 'slot' }
  | { kind: 'blocked'; blockedBy: { title: string; reason: 'failed' | 'deleted' } | null; summary: string }
  | { kind: 'starting' }
  | { kind: 'running' }
  | { kind: 'completed'; summary: string }
  | { kind: 'failed'; summary: string }
  | { kind: 'stopped' }
  | { kind: 'new' }

// The requests a thread's CLI waits on live outside the thread, for as long as the CLI runs.
export type OpenRequests = { approval: PendingApproval | undefined; input: string | undefined }

const reportedState = ({ status, summary }: ThreadReport): WorkerState =>
  status === 'blocked' ? { kind: 'blocked', blockedBy: null, summary } : { kind: status, summary }

export const workerState = (
  thread: Thread,
  threads: ReadonlyArray<Thread>,
  { approval, input }: OpenRequests,
  now: number
): WorkerState => {
  if (approval) return { kind: 'approval', tool: approval.tool, detail: approval.detail, requestId: approval.requestId }
  if (input !== undefined) return { kind: 'input', question: input }
  const [question] = openQuestionsOf(threads, thread)
  if (question) return { kind: 'asked', question: question.question, questionId: question.id }
  if (thread.turnStartedAt !== null) {
    const hasWorked = thread.items.some((item) => item.kind !== 'user' && item.kind !== 'notice')
    return { kind: hasWorked ? 'running' : 'starting' }
  }
  if (thread.parent?.blockedBy) return { kind: 'blocked', blockedBy: thread.parent.blockedBy, summary: '' }
  if (thread.parent?.waiting) {
    const titles = (thread.parent.dependsOn ?? []).flatMap((id) => {
      const dependency = threads.find((candidate) => candidate.id === id)
      return dependency && dependencyState(dependency, threads, now) !== 'completed' ? [dependency.title] : []
    })
    return titles.length > 0 ? { kind: 'dependencies', titles } : { kind: 'slot' }
  }
  if (thread.report) return reportedState(thread.report)
  switch (thread.lastTurnStatus) {
    case null:
      return { kind: 'new' }
    case 'done':
      return { kind: 'completed', summary: '' }
    case 'failed':
      return { kind: 'failed', summary: '' }
    case 'stopped':
      return { kind: 'stopped' }
  }
}

export const needsAnswer = (state: WorkerState) =>
  state.kind === 'approval' || state.kind === 'input' || state.kind === 'asked'

// Names the one request, so a wait that already returned it does not return for it again.
export const needKey = (threadId: string, state: WorkerState) => {
  switch (state.kind) {
    case 'approval':
      return `${threadId}/${state.requestId}`
    case 'asked':
      return `${threadId}/${state.questionId}`
    case 'input':
      return `${threadId}/${state.question}`
    default:
      return null
  }
}

const inline = (text: string) => clip(text.replace(/\s+/g, ' ').trim(), MAX_STATE_DETAIL_CHARS).replace('\n', ' ')

const withSummary = (word: string, summary: string) => (summary.trim() === '' ? word : `${word} (“${inline(summary)}”)`)

// For the agent, so it stays English.
export const stateText = (state: WorkerState) => {
  switch (state.kind) {
    case 'approval':
      return `needs approval for ${state.tool}: “${inline(state.detail)}” (requestId ${state.requestId})`
    case 'input':
      return `asked the user: “${inline(state.question)}”`
    case 'asked':
      return `asked you: “${inline(state.question)}” (questionId ${state.questionId})`
    case 'dependencies':
      return `waiting for ${state.titles.map((title) => `"${title}"`).join(', ')}`
    case 'slot':
      return 'waiting for a free slot'
    case 'blocked':
      if (state.blockedBy === null) return withSummary('blocked', state.summary)
      return `blocked: "${state.blockedBy.title}" ${state.blockedBy.reason === 'deleted' ? 'was deleted' : 'did not complete'}, so this never started`
    case 'starting':
      return 'starting'
    case 'running':
      return 'running'
    case 'completed':
      return withSummary('completed', state.summary)
    case 'failed':
      return withSummary('failed', state.summary)
    case 'stopped':
      return 'stopped'
    case 'new':
      return 'not started'
  }
}

export type ThreadLine = {
  thread: Pick<Thread, 'id' | 'title' | 'parent'>
  account: string
  role: 'parent' | 'sub-thread'
  state: WorkerState
}

export const threadLine = ({ thread, account, role, state }: ThreadLine) => {
  const workspace = thread.parent ? `, workspace ${thread.parent.workspace}` : ''
  return `- ${thread.id} "${thread.title}" (${role}): ${stateText(state)}, on ${account}${workspace}`
}
