import type { PrCheck, PrSummary } from '@/lib/ipc'
import type { ChecksCount } from './types'

export const countChecks = (checks: ReadonlyArray<PrCheck>): ChecksCount => ({
  total: checks.length,
  failed: checks.filter((check) => check.state === 'failed').length,
  running: checks.filter((check) => check.state === 'pending').length,
  passed: checks.filter((check) => check.state === 'passed').length
})

export const isLive = (pr: Pick<PrSummary, 'state'>) => pr.state === 'open' || pr.state === 'draft'

// A branch reused after a merge has several; the open one wins, then the most recently updated.
export const pickBranchPullRequest = (pullRequests: ReadonlyArray<PrSummary>, branch: string) => {
  const own = pullRequests.filter((pr) => pr.headRef === branch)
  return own.find(isLive) ?? own[0] ?? null
}
