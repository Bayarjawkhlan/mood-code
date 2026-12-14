import type { PrQuery, PrState } from '@/lib/ipc'

// `hiddenProjects` holds the ids of projects left out; empty means every project.
export type PrFilters = Omit<PrQuery, 'repos' | 'after'> & { hiddenProjects: Array<string> }

export type ProjectRepo = { repo: string; projectId: string; root: string }

export type PrTab = 'summary' | 'timeline' | 'code'

export type ChecksCount = { total: number; failed: number; running: number; passed: number }

// `checks` is null for a closed or merged pull request, and for one with no checks.
export type BranchPullRequest = {
  repo: string
  number: number
  title: string
  state: PrState
  checks: ChecksCount | null
}
