import { useMemo } from 'react'
import { useSettings } from '@/features/settings/store'
import { useApprovals, useQuestions } from '@/features/threads/store'
import type { RailOrder } from './order'
import { useRail } from './store'

const waitingIds = (state: { byThread: Record<string, ReadonlyArray<unknown>> }) =>
  Object.keys(state.byThread)
    .filter((id) => (state.byThread[id]?.length ?? 0) > 0)
    .toSorted()
    .join('\n')

export const useRailOrder = (): RailOrder => {
  const projects = useSettings((state) => state.projectOrder)
  const threads = useSettings((state) => state.threadOrder)
  const projectsByHand = useRail((state) => state.projectsByHand)
  const approvals = useApprovals((state) => (threads === 'needsYou' ? waitingIds(state) : ''))
  const questions = useQuestions((state) => (threads === 'needsYou' ? waitingIds(state) : ''))

  return useMemo(
    () => ({
      projects,
      projectsByHand,
      threads,
      waiting: new Set(`${approvals}\n${questions}`.split('\n').filter(Boolean))
    }),
    [projects, projectsByHand, threads, approvals, questions]
  )
}
