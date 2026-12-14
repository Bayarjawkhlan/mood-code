import { describe, expect, it } from 'vitest'
import type { PrCheck, PrSummary } from '@/lib/ipc'
import { countChecks, pickBranchPullRequest } from './checks'

const summary = (number: number, headRef: string, state: PrSummary['state']): PrSummary => ({
  repo: 'o/r',
  number,
  title: `PR ${number}`,
  state,
  url: `https://github.com/o/r/pull/${number}`,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  author: null,
  headRef,
  baseRef: 'main',
  comments: 0,
  labels: [],
  checks: null,
  review: null
})

const check = (state: PrCheck['state']): PrCheck => ({ name: state, workflow: null, state, url: null, runId: null })

describe('pickBranchPullRequest', () => {
  it('prefers the open pull request over a newer merged one', () => {
    const found = pickBranchPullRequest(
      [summary(3, 'feat/x', 'merged'), summary(5, 'feat/x', 'open'), summary(7, 'feat/x', 'closed')],
      'feat/x'
    )
    expect(found?.number).toBe(5)
  })

  it('falls back to the most recent one when none is open', () => {
    expect(
      pickBranchPullRequest([summary(3, 'feat/x', 'merged'), summary(2, 'feat/x', 'closed')], 'feat/x')?.number
    ).toBe(3)
  })

  it('ignores a branch whose name only contains the head', () => {
    expect(pickBranchPullRequest([summary(4, 'feat/x-two', 'open')], 'feat/x')).toBeNull()
  })
})

describe('countChecks', () => {
  it('counts failed, running and passed checks', () => {
    expect(
      countChecks([check('failed'), check('pending'), check('pending'), check('passed'), check('skipped')])
    ).toEqual({
      total: 5,
      failed: 1,
      running: 2,
      passed: 1
    })
  })
})
