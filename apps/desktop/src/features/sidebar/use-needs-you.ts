import { useCallback } from 'react'
import { useApprovals, useQuestions } from '@/features/threads/store'

export const useNeedsYou = () => {
  const approvals = useApprovals((state) => state.byThread)
  const questions = useQuestions((state) => state.byThread)

  return useCallback(
    (threadId: string) => (approvals[threadId]?.length ?? 0) + (questions[threadId]?.length ?? 0) > 0,
    [approvals, questions]
  )
}
