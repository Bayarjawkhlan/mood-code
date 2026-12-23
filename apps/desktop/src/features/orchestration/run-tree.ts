import { useApprovals, useQuestions } from '@/features/threads/store'
import { answerApproval, answerQuestion } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { withDescendants } from './lifecycle'
import { stopThreadTree } from './utils'

// A result posted while its parent cannot be woken stays undelivered for good, so only a fresh one counts.
const MAIL_MS = 30_000

// A sub-thread's result is on its way to this thread and will start its next turn.
export const hasMail = (threadId: string) => {
  const thread = useWorkspace.getState().threads.find((candidate) => candidate.id === threadId)
  if (!thread || thread.wakeOnResults === false || thread.lastTurnStatus !== 'done') return false
  const since = Date.now() - MAIL_MS
  return thread.items.some((item) => item.kind === 'threadResult' && !item.delivered && (item.at ?? 0) > since)
}

// A thread that waits for an answer cannot end its turn, so open requests are declined before the stop.
export const stopTreeAndRequests = (threadId: string) => {
  for (const member of withDescendants(useWorkspace.getState().threads, threadId)) {
    for (const approval of useApprovals.getState().byThread[member.id] ?? [])
      void answerApproval(member.id, approval.requestId, 'deny')
    for (const question of useQuestions.getState().byThread[member.id] ?? [])
      void answerQuestion(member.id, question.requestId, null)
  }
  stopThreadTree(threadId)
}
