import { treeOf } from '@/features/schedules/engine'
import type { Thread } from '@/features/workspace/types'
import { useApprovals, useQuestions } from './store'

export const isAsking = (threadId: string) =>
  (useApprovals.getState().byThread[threadId]?.length ?? 0) > 0 ||
  (useQuestions.getState().byThread[threadId]?.length ?? 0) > 0

// Whether the thread or a sub-thread below it waits for an answer.
export const isRunAsking = (threads: ReadonlyArray<Thread>, threadId: string) =>
  treeOf(threads, threadId).some((member) => isAsking(member.id))
