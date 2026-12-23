import type { MergeWith } from '@/features/settings/types'
import type { MergeMethod } from '@/lib/ipc'

// `allowed` is what the repository allows, the app's own order first.
export const startMethod = (allowed: ReadonlyArray<MergeMethod>, mergeWith: MergeWith, last: string): MergeMethod =>
  allowed.find((method) => method === (mergeWith === 'last' ? last : mergeWith)) ?? allowed[0] ?? 'squash'
