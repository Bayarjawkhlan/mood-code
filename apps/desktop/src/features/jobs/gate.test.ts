import { describe, expect, it } from 'vitest'
import { MAX_CHECK_RUNS, REVIEW_LIMIT_MS } from './constants'
import { T0, aChange, aCheck, aHandIn, aJob, aReview } from './fixtures'
import { NO_TRIES, gateOf, isCheckAllowed } from './gate'
import type { GateFacts } from './gate'
import { recipeOf } from './recipes'
import type { Job } from './types'

const SINCE = T0 + 10

const handedIn = (patch: Partial<Job> = {}) => aJob('a', { handIn: aHandIn(), change: aChange(), ...patch })

const gate = (job: Job, facts: Partial<GateFacts> = {}) =>
  gateOf(job, {
    now: T0 + 100,
    recipe: recipeOf({ recipe: 'standard' }, []),
    command: 'pnpm test',
    checkAsks: null,
    since: SINCE,
    isReviewerOver: false,
    ...facts
  })

const passed = { check: aCheck(), review: aReview('pass') }

describe('the gate', () => {
  it('runs the check of someone else only on the files the user said yes to', () => {
    const asks = { checkAsks: 'mallory' }
    expect(gate(handedIn(), asks)).toEqual({ kind: 'stuck', reason: { kind: 'checkAsks', by: 'mallory' } })
    const change = aChange()
    expect(isCheckAllowed({ change, checkYes: { tree: change.tree, at: 0 } })).toBe(true)
    expect(isCheckAllowed({ change, checkYes: { tree: 'before', at: change.at } })).toBe(false)
    const noGit = { ...change, tree: null }
    expect(isCheckAllowed({ change: noGit, checkYes: { tree: null, at: change.at - 1 } })).toBe(false)
  })

  it('lets no pass through that says less than it seems to', () => {
    const inputs = [{ path: 'package.json', why: 'script' as const, detail: null }]
    const recipe = { ...recipeOf({ recipe: 'standard' }, []), stages: ['build', 'check'] as const }
    const changed = handedIn({ change: aChange({ inputs }), check: aCheck() })
    expect(gate(changed, { recipe })).toEqual({ kind: 'stuck', reason: { kind: 'inputsChanged', count: 1 } })
    expect(gate(changed)).toEqual({ kind: 'review' })
    expect(gate(handedIn({ check: aCheck('onlyThere') }))).toEqual({
      kind: 'stuck',
      reason: { kind: 'checkOnlyThere' }
    })
    const what = { kind: 'otherBranch' as const, text: 'x' }
    const loose = { change: aChange({ notCommitted: what }), ...passed }
    expect(gate(handedIn(loose))).toEqual({ kind: 'sendBack', why: 'commit' })
    expect(gate(handedIn({ ...loose, tries: { ...NO_TRIES, commits: 2 } }))).toEqual({
      kind: 'stuck',
      reason: { kind: 'notCommitted', what }
    })
  })

  it('goes from the change over the check to the review, and lets only a full set through', () => {
    expect(gate(handedIn({ change: null }))).toEqual({ kind: 'look' })
    expect(gate(handedIn())).toEqual({ kind: 'check' })
    expect(gate(handedIn({ check: aCheck() }))).toEqual({ kind: 'review' })
    expect(gate(handedIn({ check: aCheck(), review: aReview(null) }))).toEqual({ kind: 'reviewing' })
    expect(gate(handedIn(passed))).toEqual({ kind: 'passed' })
  })

  it('takes no result from before the last change, whether a turn or somebody else made it', () => {
    // A turn ended after the results: everything is read again.
    expect(gate(handedIn(passed), { since: T0 + 50 })).toEqual({ kind: 'look' })
    const change = aChange({ at: T0 + 60, tree: 'tree-2' })
    expect(gate(handedIn({ ...passed, change }))).toEqual({ kind: 'check' })
    const check = aCheck('passed', { at: T0 + 60, tree: 'tree-2' })
    expect(gate(handedIn({ ...passed, change, check }))).toEqual({ kind: 'review' })
    // The files are the same, but the check that passed was another command.
    expect(gate(handedIn(passed), { command: 'pnpm check' })).toEqual({ kind: 'check' })
    // A failure about other files is no failure of these.
    expect(gate(handedIn({ change, check: aCheck('failed') }))).toEqual({ kind: 'check' })
  })

  it('never lets work through that changed nothing and does not say why', () => {
    const change = aChange({ fileCount: 0, files: [] })
    const empty = handedIn({ ...passed, change })
    expect(gate(empty)).toEqual({ kind: 'sendBack', why: 'empty' })
    expect(gate({ ...empty, tries: { ...NO_TRIES, empty: 1 } })).toMatchObject({ reason: { kind: 'nothingChanged' } })
    expect(gate({ ...empty, handIn: { ...aHandIn(), noChange: 'Was fixed already' } })).toEqual({ kind: 'passed' })
    // The recipe with nothing but a build still wants a change.
    const quick = { recipe: recipeOf({ recipe: 'quick' }, []) }
    expect(gate(empty, quick)).toEqual({ kind: 'sendBack', why: 'empty' })
    expect(gate(handedIn(), quick)).toEqual({ kind: 'passed' })
  })

  it('sends a failed check back twice, then needs the user', () => {
    const failed = handedIn({ check: aCheck('failed') })
    const after = (checkFixes: number) => gate({ ...failed, tries: { ...NO_TRIES, checkFixes } })
    expect(after(0)).toEqual({ kind: 'sendBack', why: 'check' })
    expect(after(1)).toEqual({ kind: 'sendBack', why: 'check' })
    expect(after(2)).toEqual({ kind: 'stuck', reason: { kind: 'checkFailed', isTimeout: false, rounds: 2 } })
    expect(gate(handedIn({ check: aCheck('broken', { output: 'no folder' }) }))).toMatchObject({
      reason: { kind: 'checkBroken', text: 'no folder' }
    })
    const recipe = { ...recipeOf({ recipe: 'standard' }, []), stages: ['build', 'check', 'review'] as const }
    expect(gate(failed, { recipe })).toMatchObject({ reason: { kind: 'checkFailed', rounds: 0 } })
  })

  it('does not run a check for ever that never gives a result that counts', () => {
    const job = handedIn({ tries: { ...NO_TRIES, checks: MAX_CHECK_RUNS } })
    expect(gate(job)).toEqual({ kind: 'stuck', reason: { kind: 'filesKeepChanging' } })
  })

  it('sends a review with changes back twice, then needs the user', () => {
    const job = handedIn({ check: aCheck(), review: aReview('changes') })
    const after = (reviewFixes: number) => gate({ ...job, tries: { ...NO_TRIES, reviewFixes } })
    expect(after(1)).toEqual({ kind: 'sendBack', why: 'review' })
    expect(after(2)).toEqual({ kind: 'stuck', reason: { kind: 'reviewChanges', count: 1, rounds: 2 } })
  })

  it('replaces a reviewer that is gone or takes too long once', () => {
    const job = handedIn({ check: aCheck(), review: aReview(null) })
    expect(gate(job, { isReviewerOver: true })).toEqual({ kind: 'dropReviewer' })
    expect(gate(job, { now: T0 + 41 + REVIEW_LIMIT_MS })).toEqual({ kind: 'dropReviewer' })
    const crashed = { ...job, review: aReview('none', { summary: 'Crashed' }) }
    expect(gate({ ...crashed, tries: { ...NO_TRIES, reviews: 1 } })).toEqual({ kind: 'review' })
    expect(gate({ ...crashed, tries: { ...NO_TRIES, reviews: 2 } })).toMatchObject({
      reason: { kind: 'reviewFailed', text: 'Crashed' }
    })
  })

  it('goes on without a check nobody confirmed, and stops when Git cannot be read', () => {
    expect(gate(handedIn(), { command: null })).toEqual({ kind: 'review' })
    expect(gate(handedIn({ change: aChange({ problem: 'locked' }) }))).toMatchObject({
      reason: { kind: 'gitFailed', text: 'locked' }
    })
  })
})
