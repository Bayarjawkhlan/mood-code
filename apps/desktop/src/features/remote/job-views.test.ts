import '@/lib/page-stub'
import { describe, expect, it } from 'vitest'
import type { JobCard } from '@mood-code/protocol'
import { P1, T0, aChange, aCheck, aHandIn, aJob, aRequest, aReview, running } from '@/features/jobs/fixtures'
import { recipeOf } from '@/features/jobs/recipes'
import type { Job, JobReason, JobView } from '@/features/jobs/types'
import { byteLength } from './clip'
import { JOB_TEXT_MAX_BYTES } from './constants'
import { compareCards, toAway, toCounts, toJobCard, toJobDetail, toMergeRecord } from './job-views'
import type { JobCardFacts, JobDetailFacts } from './job-views'

const aView = (patch: Partial<JobView> = {}): JobView => ({
  id: 'a',
  column: 'pending',
  group: null,
  stage: null,
  reason: null,
  isOpen: false,
  holdsSlot: false,
  subThreads: 0,
  worksBeside: false,
  ...patch
})

const factsOf = (job: Job, patch: Partial<JobCardFacts> = {}): JobCardFacts => ({
  rules: { mode: 'ask', recipe: recipeOf(job, []), command: 'pnpm test' },
  overlaps: undefined,
  facts: null,
  agent: 'claude',
  model: 'Opus',
  hasThread: job.threadId !== null,
  mayAsk: false,
  now: T0,
  ...patch
})

const detailFacts = (job: Job, patch: Partial<JobDetailFacts> = {}): JobDetailFacts => ({
  known: factsOf(job),
  recipeLabel: 'Quick',
  hasChanges: false,
  hasReviewThread: false,
  titleOf: (id) => (id === 'b' ? 'Job b' : undefined),
  ...patch
})

const needsYou = (reason: JobReason) => aView({ column: 'waiting', group: 'needsYou', reason })

const handedIn = (patch: Partial<Job> = {}) =>
  running('a', {
    recipe: 'standard',
    phase: { kind: 'handedIn', at: T0 + 50 },
    work: { base: 'main', branch: 'a', path: '/wt/a' },
    handIn: aHandIn(),
    change: aChange(),
    check: aCheck(),
    review: aReview('pass'),
    ...patch
  })

const toReview = aView({ column: 'done', group: 'toReview', reason: { kind: 'handedIn' } })

const card = (job: Job, view: JobView, patch: Partial<JobCardFacts> = {}) => toJobCard(job, view, factsOf(job, patch))

describe('a card', () => {
  it('says why the job stands there, and what it offers', () => {
    const job = running('a', { recipe: 'standard' })
    const view = { ...needsYou({ kind: 'failed', text: 'Out of memory' }), stage: 'build' as const }
    const shown = card(job, view)
    expect(shown.reason).toMatchObject({ kind: 'failed', warn: true })
    expect(shown.main).toMatchObject({ action: 'start' })
    expect(shown.actions).toContain('start')
    expect(shown.stages.map(({ stage, state }) => [stage, state])).toEqual([
      ['build', 'stuck'],
      ['check', 'ahead'],
      ['review', 'ahead'],
      ['fix', 'ahead']
    ])
  })

  it('names the results and the person behind a finished job', () => {
    const job = handedIn({ request: aRequest({ requester: 'ana-k' }), check: aCheck('failed') })
    const shown = card(job, toReview, { rules: { mode: 'collect', recipe: recipeOf(job, []), command: 'pnpm test' } })
    expect(shown.tags.map(({ kind, warn }) => [kind, warn])).toEqual([
      ['check', true],
      ['review', false],
      ['notAlone', false],
      ['askedBy', false]
    ])
    expect(shown.main?.action).toBe('merge')
  })

  it('always offers its main action among the others', () => {
    const others = { name: 'origin/main', count: 1, canForward: true }
    const reasons: Array<JobReason> = [
      { kind: 'question', text: 'Which?' },
      { kind: 'failed', text: null },
      { kind: 'usageLimit', resetsAt: null },
      { kind: 'startFailed', text: 'No' },
      { kind: 'overLimit', what: 'time', limit: 60 },
      { kind: 'noHandIn' },
      { kind: 'interruptedAgain' },
      { kind: 'missed', at: T0 },
      { kind: 'threadDeleted' },
      { kind: 'heldBack', title: 'b', why: 'paused', count: 1 },
      { kind: 'planReady' },
      { kind: 'checkAsks', by: 'ana-k' },
      { kind: 'gitFailed', text: 'No' },
      { kind: 'checkFailed', isTimeout: false, rounds: 2 },
      { kind: 'checkBroken', text: 'No' },
      { kind: 'filesKeepChanging' },
      { kind: 'noReviewer', why: 'gone', by: 'Codex' },
      { kind: 'reviewFailed', text: 'No' },
      { kind: 'landStopped', target: 'main', problem: { kind: 'conflict', files: ['a'] } },
      { kind: 'landStopped', target: 'main', problem: { kind: 'nothing' } },
      { kind: 'landStopped', target: 'main', problem: { kind: 'keepsMoving' } },
      { kind: 'landStopped', target: 'main', problem: { kind: 'blocked', obstacle: { kind: 'others', ...others } } }
    ]
    const job = handedIn({ phase: { kind: 'running', at: T0 } })
    for (const reason of reasons) {
      const { main, actions } = card(job, needsYou(reason))
      expect([reason.kind, main !== null && actions.includes(main.action)]).toEqual([reason.kind, true])
    }
    const pending = card(aJob('a', { projectId: null }), aView({ reason: { kind: 'noProject' } }))
    expect([pending.main?.action, pending.actions.includes('pickProject')]).toEqual(['pickProject', true])
    expect(card(job, needsYou({ kind: 'nothingChanged' })).main).toBeNull()
  })

  it('sends whole numbers and no thread that is gone', () => {
    const facts = { added: 1, removed: 0, files: 1, tokens: null, costUsd: null, workedMs: 1500.7 }
    const shown = card(running('a', { order: 1.5 }), aView(), { facts, hasThread: false })
    expect(shown).toMatchObject({ workedMs: 1501, threadId: null })
    expect(shown.sort.every(Number.isInteger)).toBe(true)
  })

  it('sorts as the board does', () => {
    const sorted = (cards: Array<Pick<JobCard, 'id' | 'sort'>>) =>
      (cards as Array<JobCard>).toSorted(compareCards).map(({ id }) => id)
    const one = { id: 'b', sort: [1, 2, 3] as [number, number, number] }
    expect(sorted([{ id: 'c', sort: [2, 0, 0] }, one, { ...one, id: 'a' }, { id: 'd', sort: [1, 1, 9] }])).toEqual([
      'd',
      'a',
      'b',
      'c'
    ])
  })
})

describe('the detail of a job', () => {
  it('answers each point for the agent and the reviewer', () => {
    const answer = { id: 'd1', met: true, proof: 'Ran it' }
    const job = handedIn({
      doneWhen: [
        { id: 'd1', text: 'Works' },
        { id: 'd2', text: 'Is fast' }
      ],
      handIn: { ...aHandIn(), checks: [answer] },
      review: aReview('changes', { checks: [{ ...answer, met: false }] })
    })
    expect(toJobDetail(job, toReview, detailFacts(job)).points).toEqual([
      { id: 'd1', text: 'Works', agent: { met: true, proof: 'Ran it' }, reviewer: { met: false, proof: 'Ran it' } },
      { id: 'd2', text: 'Is fast', agent: null, reviewer: null }
    ])
  })

  it('marks results about other files as old, and shows text by others as theirs', () => {
    const quote = { label: 'GitHub issue #4', url: 'https://x', text: 'Do it' }
    const job = handedIn({ change: aChange({ tree: 'tree-2' }), quote, textBy: 'ana-k', after: ['b', 'gone'] })
    const detail = toJobDetail(job, toReview, detailFacts(job))
    expect([detail.check?.state, detail.review?.state]).toEqual(['old', 'old'])
    expect(detail).toMatchObject({ quote, textBy: 'ana-k', askedBy: null, after: [{ jobId: 'b', title: 'Job b' }] })
  })

  it('keeps the end of a long output and the start of a long text', () => {
    const long = `${'ä'.repeat(JOB_TEXT_MAX_BYTES)}!`
    const job = handedIn({ check: aCheck('failed', { output: long }), description: long })
    const { check, description, descriptionTruncated } = toJobDetail(job, toReview, detailFacts(job))
    expect(check?.output.endsWith('!')).toBe(true)
    expect([check?.outputTruncated, descriptionTruncated]).toEqual([true, true])
    expect(byteLength(check?.output ?? '')).toBeLessThanOrEqual(JOB_TEXT_MAX_BYTES)
    expect(byteLength(description)).toBeLessThanOrEqual(JOB_TEXT_MAX_BYTES)
  })

  it('shows the last hand-in as outdated once the work went on', () => {
    const job = handedIn({ handIn: null, lastHandIn: aHandIn(7) })
    expect(toJobDetail(job, toReview, detailFacts(job)).handIn).toMatchObject({ at: 7, outdated: true })
  })
})

describe('the board', () => {
  it('counts what needs the user on its own', () => {
    const views = [aView(), needsYou({ kind: 'noHandIn' }), toReview, aView({ column: 'done', group: 'finished' })]
    expect(toCounts(views)).toEqual({ pending: 1, waiting: 1, implementing: 0, needsYou: 1, toReview: 1, finished: 1 })
  })

  it('sums up what happened while the user was away', () => {
    const job = handedIn({ handIn: { ...aHandIn(), summary: '`login` works\nAnd more' } })
    const spent = { workedMs: 0, tokens: null, costUsd: null }
    const report = { ready: [job], needsYou: [], landed: [], added: 2, spent }
    const away = toAway(T0, { ...report, next: { kind: 'job', job, why: 'ready' } }, T0 + 1)
    expect(away.ready).toEqual([{ jobId: 'a', title: 'Job a', text: 'login works' }])
    expect(away).toMatchObject({ from: T0, added: 2, next: { type: 'job', jobId: 'a' } })
  })

  it('names the jobs of the last merge that are still there', () => {
    const entry = (id: string) => ({ id, branch: id, commit: `c-${id}` })
    const record = toMergeRecord(
      {
        from: 'c1',
        commit: 'c2',
        at: T0,
        target: 'main',
        batch: null,
        jobs: [entry('b'), entry('gone')],
        night: null,
        moved: [],
        isUndoing: false,
        cutOff: null
      },
      (id) => (id === 'b' ? P1 : undefined)
    )
    expect(record).toMatchObject({ commit: 'c2', jobs: [{ jobId: 'b', title: P1 }], problem: null })
  })
})
