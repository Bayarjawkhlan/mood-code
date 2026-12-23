import type { PromptRequest } from '@/features/workspace/types'
import type { Access } from '@/lib/ipc'

const ACCESS_LEVELS: ReadonlyArray<Access> = ['supervised', 'autoEdits', 'auto', 'full']

export const lowerAccess = (a: Access, b: Access) => (ACCESS_LEVELS.indexOf(a) <= ACCESS_LEVELS.indexOf(b) ? a : b)

// The part of a request that later turns keep: who asked and how much they may use. Its reply and its trigger run stay
// with the first prompt.
export const carriedRequest = ({ runId: _ended, ...request }: PromptRequest): PromptRequest | undefined =>
  request.access === null ? undefined : { ...request, requestId: null, reply: false, text: null }
