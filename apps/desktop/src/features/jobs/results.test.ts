import { i18n } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import { aJob } from './fixtures'
import { recipeOf } from './recipes'
import { checkState, resultLines, reviewState } from './results'
import type { CheckRun, Job, JobChange, ReviewRun } from './types'

const change = (tree: string | null): JobChange => ({
  at: 50,
  tree,
  added: 1,
  removed: 0,
  fileCount: 1,
  files: ['a.ts'],
  kind: null,
  inputs: [],
  problem: null,
  snapshot: null,
  notCommitted: null,
  isOnBase: false
})

const handIn = { at: 10, summary: '', checks: [], followUps: [], noChange: null }

const check = (patch: Partial<CheckRun> = {}): CheckRun => ({
  at: 20,
  tree: 'x',
  command: 'pnpm test',
  outcome: 'passed',
  code: 0,
  output: '',
  durationMs: 1,
  ...patch
})

const review = (patch: Partial<ReviewRun> = {}): ReviewRun => ({
  at: 30,
  tree: 'x',
  threadId: 't',
  instanceId: 'codex:default',
  by: 'Codex',
  verdict: 'pass',
  summary: '',
  findings: [],
  checks: [],
  ...patch
})

describe('what a result still says', () => {
  const job = { change: change('x'), check: check(), review: review(), handIn }

  it('holds for the files it was made from', () => {
    expect(checkState(job)).toBe('passed')
    expect(reviewState(job)).toBe('passed')
  })

  it('is old once a file changed, even without a new hand-in', () => {
    expect(checkState({ ...job, change: change('y') })).toBe('old')
    expect(reviewState({ ...job, change: change('y') })).toBe('old')
  })

  it('is old when it is from before the hand-in, which is all there is to tell without Git', () => {
    const later = { ...handIn, at: 40 }
    const noGit = { change: change(null), check: check({ tree: null }), review: review({ tree: null }), handIn: later }
    expect(checkState(noGit)).toBe('old')
    expect(reviewState(noGit)).toBe('old')
  })

  it('never reads a check that could not run, or a review without an answer, as a result', () => {
    expect(checkState({ ...job, check: check({ outcome: 'broken' }) })).toBe('missing')
    expect(reviewState({ ...job, review: review({ verdict: null }) })).toBe('missing')
    expect(reviewState({ ...job, review: review({ verdict: 'none' }) })).toBe('missing')
  })

  it('tells a failed check and asked changes from a pass', () => {
    expect(checkState({ ...job, check: check({ outcome: 'timedOut' }) })).toBe('failed')
    expect(reviewState({ ...job, review: review({ verdict: 'changes' }) })).toBe('failed')
  })

  it('says that nothing ran, and never that it passed', () => {
    i18n.loadAndActivate({ locale: 'en', messages: {} })
    const bare = aJob('a', { change: change('x'), handIn })
    const lines = (recipe: string) =>
      resultLines(bare, recipeOf({ ...bare, recipe }, [])).map(({ isProblem }) => isProblem)
    expect(checkState(bare)).toBe('missing')
    expect(lines('standard')).toEqual([true, true])
    expect(lines('quick')).toEqual([false, false])
  })

  it('has only the report to show where there was nothing to check or review', () => {
    i18n.loadAndActivate({ locale: 'en', messages: {} })
    const report = { at: 10, chars: 5 }
    const answered = aJob('a', {
      recipe: 'auto',
      change: { ...change('x'), fileCount: 0, kind: 'research' },
      handIn,
      report
    })
    const lines = (handed: Job) => resultLines(handed, recipeOf(handed, [])).map(({ id }) => id)
    expect(lines(answered)).toEqual(['report'])
    expect(lines({ ...answered, change: change('x') })).toEqual(['report', 'check', 'review'])
    // Without Git no file is seen, which is no proof that none changed.
    expect(lines({ ...answered, change: { ...change(null), fileCount: 0, kind: 'code' } })).toContain('check')
    expect(lines({ ...answered, recipe: 'standard' })).toEqual(['report', 'check', 'review'])
  })
})
