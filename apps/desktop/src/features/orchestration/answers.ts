import type { ApprovalDecision } from '@/lib/ipc'

export type ApprovalAnswer =
  | { by: 'user'; decision: ApprovalDecision }
  | { by: 'agent'; decision: ApprovalDecision; title: string }

const MAX_ANSWERS = 200

const answers = new Map<string, ApprovalAnswer>()

// Codex numbers its requests, so an id alone is not unique across threads.
export const requestKey = (threadId: string, requestId: string) => `${threadId}/${requestId}`

export const recordAnswer = (threadId: string, requestId: string, answer: ApprovalAnswer | null) => {
  const key = requestKey(threadId, requestId)
  answers.delete(key)
  if (answer === null) return
  answers.set(key, answer)
  const [oldest] = answers.keys()
  if (answers.size > MAX_ANSWERS && oldest !== undefined) answers.delete(oldest)
}

export const answerOfApproval = (threadId: string, requestId: string) => answers.get(requestKey(threadId, requestId))

export const coordinatorAnswer = (threadId: string, requestId: string) => {
  const answer = answerOfApproval(threadId, requestId)
  return answer?.by === 'agent' ? answer : null
}
