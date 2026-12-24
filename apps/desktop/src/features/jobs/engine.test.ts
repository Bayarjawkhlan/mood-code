import { describe, expect, it } from 'vitest'
import { aPrompt, aThread, link } from '@/features/orchestration/fixtures'
import type { Thread } from '@/features/workspace/types'
import { APPROVAL_WAIT_MS, MISSED_AFTER_MS, STOP_GRACE_MS } from './constants'
import { boardOf, canStartAnyway, factoryState, jobTree, nextSteps, openWave, startWarnings, wouldLoop } from './engine'
import type { JobsWorld } from './engine'
import {
  HOUR,
  P1,
  P2,
  T0,
  aChange,
  aCheck,
  aHandIn,
  aJob,
  aWorld,
  atWork,
  ended,
  queued,
  running,
  subOf,
  threadOf,
  viewIn
} from './fixtures'
import type { Job } from './types'

const placeOf = (job: Job, threads: Array<Thread> = [], patch: Partial<JobsWorld> = {}) => {
  const { column, group, reason } = viewIn(aWorld({ jobs: [job], threads, ...patch }), job.id)
  return [column, group, reason?.kind ?? null]
}

const stepsOf = (world: JobsWorld) => nextSteps(world).steps.map((step) => `${step.type} ${step.jobId}`)

describe('where a job stands', () => {
  it('follows its thread while it runs', () => {
    expect(placeOf(running('a'), [atWork('a')])).toEqual(['implementing', null, null])
    expect(placeOf(running('a'), [ended('a', 'failed')])).toEqual(['waiting', 'needsYou', 'failed'])
    expect(placeOf(running('a'), [ended('a', 'stopped')])).toEqual(['waiting', 'paused', 'stoppedInThread'])
    expect(placeOf(running('a', { handIn: aHandIn(), change: aChange() }), [ended('a')])).toEqual([
      'done',
      'toReview',
      'handedIn'
    ])
    expect(placeOf(running('a'), [])).toEqual(['waiting', 'needsYou', 'threadDeleted'])
  })

  it('says a job without a hand-in is handing in until it was asked and still did not', () => {
    expect(placeOf(running('a'), [ended('a')])).toEqual(['implementing', null, 'handingIn'])
    expect(placeOf(running('a', { handInAskedAt: T0 + 5 }), [ended('a')])).toEqual(['waiting', 'needsYou', 'noHandIn'])
    expect(placeOf(running('a', { handInAskedAt: T0 + 50 }), [atWork('a')])).toEqual([
      'implementing',
      null,
      'handingIn'
    ])
  })

  it('waits for sub-threads, their results and queued prompts before it calls a turn the end', () => {
    const sub = subOf('s', 't-a', { turnStartedAt: T0 + 2 })
    expect(placeOf(running('a'), [ended('a'), sub])).toEqual(['implementing', null, null])
    expect(viewIn(aWorld({ jobs: [running('a')], threads: [ended('a'), sub] }), 'a').subThreads).toBe(1)
    const waiting = subOf('s', 't-a', {
      parent: link({ threadId: 't-a', waiting: true })
    })
    expect(placeOf(running('a'), [ended('a'), waiting])).toEqual(['implementing', null, null])
    expect(placeOf(running('a'), [ended('a')], { hasMail: (id) => id === 't-a' })).toEqual(['implementing', null, null])
    const next = ended('a', 'done', {
      queue: [{ id: 'q', text: 'more', images: [], by: 'owner' }]
    })
    expect(placeOf(running('a'), [next])).toEqual(['implementing', null, null])
  })

  it('does not jump between two turns', () => {
    const now = T0 + 11
    expect(placeOf(running('a', { handIn: aHandIn(), change: aChange() }), [ended('a')], { now })).toEqual([
      'implementing',
      null,
      null
    ])
    expect(placeOf(running('a'), [ended('a', 'failed')], { now })).toEqual(['implementing', null, null])
    expect(placeOf(running('a'), [ended('a', 'stopped')], { now })).toEqual(['waiting', 'paused', 'stoppedInThread'])
    expect(nextSteps(aWorld({ jobs: [running('a')], threads: [ended('a')], now })).wakeAt).toBeGreaterThan(now)
  })

  it('moves to Needs you for a question at once and for an approval only after a while', () => {
    const asked = (kind: 'question' | 'approval', since: number, threadId = 't-a') =>
      new Map([
        [threadId, [kind === 'question' ? { kind, text: 'Which currency?', since } : { kind, tool: 'Bash', since }]]
      ])
    const now = T0 + HOUR
    expect(
      placeOf(running('a'), [atWork('a')], {
        requests: asked('question', now)
      })
    ).toEqual(['waiting', 'needsYou', 'question'])
    const young = aWorld({
      jobs: [running('a')],
      threads: [atWork('a')],
      requests: asked('approval', now - 1)
    })
    expect(viewIn(young, 'a').column).toBe('implementing')
    expect(nextSteps(young).wakeAt).toBe(now - 1 + APPROVAL_WAIT_MS)
    const old = asked('approval', now - APPROVAL_WAIT_MS)
    expect(placeOf(running('a'), [atWork('a')], { requests: old })).toEqual(['waiting', 'needsYou', 'approval'])
    const sub = subOf('s', 't-a', { turnStartedAt: T0 + 2 })
    expect(
      placeOf(running('a'), [ended('a'), sub], {
        requests: asked('question', now, 's')
      })
    ).toEqual(['waiting', 'needsYou', 'question'])
    expect(placeOf(running('a'), [atWork('a')])).toEqual(['implementing', null, null])
  })

  it('shows an agent that works whatever was asked for last', () => {
    const at = { at: T0 }
    const phases: Array<Job['phase']> = [
      { kind: 'pending', ...at },
      { kind: 'queued', ...at },
      { kind: 'paused', ...at, why: 'user' },
      { kind: 'paused', ...at, why: 'interrupted' },
      { kind: 'stopped', ...at },
      { kind: 'handedIn', ...at },
      { kind: 'finished', ...at, how: 'accepted' }
    ]
    for (const phase of phases) {
      const world = aWorld({
        jobs: [running('a', { phase })],
        threads: [atWork('a')]
      })
      expect(viewIn(world, 'a').column).toBe('implementing')
      expect(stepsOf(world)).toEqual(['adopt a'])
    }
  })

  it('shows a stop at once, and takes it back when the agent does not stop', () => {
    const job = running('a', {
      phase: { kind: 'paused', at: T0 + 100, why: 'user' }
    })
    const soon = aWorld({ jobs: [job], threads: [atWork('a')], now: T0 + 200 })
    expect(viewIn(soon, 'a')).toMatchObject({
      column: 'waiting',
      group: 'paused',
      isOpen: true,
      holdsSlot: true
    })
    expect(viewIn(soon, 'a').reason).toEqual({ kind: 'stopping' })
    expect(stepsOf(soon)).toEqual([])
    const late = { ...soon, now: T0 + 100 + STOP_GRACE_MS }
    expect(viewIn(late, 'a').column).toBe('implementing')
    expect(stepsOf(late)).toEqual(['adopt a'])
    const again = {
      ...soon,
      threads: [atWork('a', { turnStartedAt: T0 + 150 })]
    }
    expect(viewIn(again, 'a').column).toBe('implementing')
    expect(placeOf(job, [ended('a', 'stopped')])).toEqual(['waiting', 'paused', 'paused'])
  })

  it('counts settling, archiving or deleting the thread as finishing it', () => {
    const review = running('a', {
      phase: { kind: 'handedIn', at: T0 + 20 },
      handIn: aHandIn(),
      change: aChange()
    })
    expect(placeOf(review, [ended('a')])).toEqual(['done', 'toReview', 'handedIn'])
    expect(placeOf(review, [ended('a', 'done', { settledAt: T0 + 30 })])).toEqual(['done', 'finished', 'finished'])
    expect(placeOf(review, [ended('a', 'done', { archivedAt: T0 + 30 })])).toEqual(['done', 'finished', 'finished'])
    expect(placeOf(review, [])).toEqual(['done', 'finished', 'finished'])
    const paused = running('a', {
      phase: { kind: 'paused', at: T0 + 20, why: 'user' }
    })
    expect(placeOf(paused, [ended('a', 'stopped', { settledAt: T0 + 30 })])).toEqual(['done', 'finished', 'finished'])
    expect(placeOf(paused, [])).toEqual(['waiting', 'needsYou', 'threadDeleted'])
  })

  it('waits by itself for a usage limit and asks when nothing will go on', () => {
    const limit = {
      hitAt: T0,
      resetsAt: T0 + 9 * HOUR,
      resumeAt: T0 + 9 * HOUR
    }
    const world = aWorld({
      jobs: [running('a')],
      threads: [ended('a', 'failed', { limit })]
    })
    expect(viewIn(world, 'a')).toMatchObject({
      column: 'waiting',
      group: 'planned',
      reason: { kind: 'limit', at: T0 + 9 * HOUR },
      isOpen: false,
      holdsSlot: true
    })
    const dead = ended('a', 'failed', {
      limit: { hitAt: T0 + HOUR - 1, resetsAt: null, resumeAt: null }
    })
    expect(placeOf(running('a'), [dead])).toEqual(['waiting', 'planned', 'accountLimit'])
    const paused = aWorld({
      jobs: [running('a')],
      threads: [dead],
      isPaused: true
    })
    expect(viewIn(paused, 'a').reason?.kind).toBe('usageLimit')
  })

  it('keeps a hand-in when only talk about it failed, and drops it when the next change did', () => {
    const items = [aPrompt('do it', { sentAt: T0 }), aPrompt('why?', { sentAt: T0 + 8 })]
    const job = running('a', { handIn: aHandIn(T0 + 9), change: aChange() })
    expect(placeOf(job, [ended('a', 'failed', { items })])).toEqual(['done', 'toReview', 'handedIn'])
    const old = running('a', { handIn: aHandIn(T0 + 5) })
    expect(placeOf(old, [ended('a', 'failed', { items })])).toEqual(['waiting', 'needsYou', 'failed'])
    // Asked for something after it handed in: what it handed in then says nothing about now.
    expect(placeOf(old, [ended('a', 'done', { items })])).toEqual(['implementing', null, 'handingIn'])
    expect(placeOf(old, [ended('a', 'stopped', { items })])).toEqual(['waiting', 'paused', 'stoppedInThread'])
  })

  it('shows a job that is being started, and one that could not be', () => {
    expect(placeOf(queued('a'), [], { launching: new Set(['a']) })).toEqual(['implementing', null, 'starting'])
    expect(placeOf(aJob('a', { startError: 'no branch' }))).toEqual(['pending', null, 'startFailed'])
    expect(placeOf(queued('a', 1, { startError: 'no branch' }))).toEqual(['waiting', 'needsYou', 'startFailed'])
    expect(placeOf(running('a', { startError: 'no branch' }), [ended('a', 'stopped')])).toEqual([
      'waiting',
      'needsYou',
      'startFailed'
    ])
    expect(placeOf(aJob('a', { projectId: null }))).toEqual(['pending', null, 'noProject'])
    expect(placeOf(queued('a', 1, { projectId: null }))).toEqual(['waiting', 'needsYou', 'noProject'])
  })

  it('says what a job back in Pending still has', () => {
    const job = running('a', { phase: { kind: 'pending', at: T0 + 20 } })
    expect(placeOf(job, [ended('a', 'stopped')])).toEqual(['pending', null, 'keepsWork'])
    expect(placeOf(aJob('a'))).toEqual(['pending', null, null])
  })

  it('stays paused when it was paused before it had a thread', () => {
    expect(placeOf(aJob('a', { phase: { kind: 'paused', at: T0, why: 'user' } }))).toEqual([
      'waiting',
      'paused',
      'paused'
    ])
  })

  it('finds a whole tree and never loops on a damaged one', () => {
    const threads = [threadOf('a'), subOf('s', 't-a'), subOf('s2', 's'), subOf('x', 'y'), subOf('y', 'x')]
    expect(jobTree(threads, 't-a').map((thread) => thread.id)).toEqual(['t-a', 's', 's2'])
    expect(jobTree(threads, 'x').map((thread) => thread.id)).toEqual(['x', 'y'])
  })
})

describe('waves and order', () => {
  const review = running('a', {
    phase: { kind: 'handedIn', at: T0 + 20 },
    handIn: aHandIn(),
    change: aChange()
  })

  it('starts a wave only when every job of the earlier ones is finished', () => {
    const jobs = [running('a'), queued('b', 2), queued('c', 2, { projectId: P2 })]
    const world = aWorld({ jobs, threads: [atWork('a')] })
    expect(viewIn(world, 'b').reason).toEqual({
      kind: 'blocked',
      count: 1,
      wave: 1,
      title: 'Job a'
    })
    expect(viewIn(world, 'b').group).toBe('wave')
    expect(stepsOf(world)).toEqual(['start c'])
    const waits = aWorld({
      jobs: [review, queued('b', 2)],
      threads: [ended('a')]
    })
    expect(viewIn(waits, 'b').reason?.kind).toBe('review')
    const done = aWorld({
      jobs: [{ ...review, phase: { kind: 'finished', at: T0, how: 'accepted' } }, queued('b', 2)]
    })
    expect(stepsOf(done)).toEqual(['start b'])
  })

  it('is not held back by jobs in Pending, unless one was picked by hand', () => {
    expect(stepsOf(aWorld({ jobs: [aJob('a', { wave: 1 }), queued('b', 2)] }))).toEqual(['start b'])
    const picked = aWorld({
      jobs: [aJob('a'), queued('b', 1, { after: ['a'] })]
    })
    expect(viewIn(picked, 'b').reason).toEqual({
      kind: 'heldBack',
      title: 'Job a',
      why: 'pending',
      count: 1
    })
  })

  it('holds back what needs a failed, stopped or paused job until the user goes on without it', () => {
    const cases: Array<[Job, Thread, string]> = [
      [running('a'), ended('a', 'failed'), 'needsYou'],
      [running('a', { phase: { kind: 'stopped', at: T0 + 20 } }), ended('a', 'stopped'), 'stopped'],
      [running('a', { phase: { kind: 'paused', at: T0 + 20, why: 'user' } }), ended('a', 'stopped'), 'paused']
    ]
    for (const [job, thread, why] of cases) {
      const world = aWorld({ jobs: [job, queued('b', 2)], threads: [thread] })
      expect(viewIn(world, 'b').reason).toEqual({
        kind: 'heldBack',
        title: 'Job a',
        why,
        count: 1
      })
      expect(stepsOf(world)).toEqual([])
      const released = {
        ...world,
        jobs: [job, queued('b', 2, { without: ['a'] })]
      }
      expect(stepsOf(released)).toEqual(['start b'])
    }
  })

  it('starts by wave, then by the order set by hand', () => {
    const jobs = [queued('c', 1, { order: 2 }), queued('b', 1, { order: 1 }), queued('a', 1, { order: 3 })]
    expect(boardOf(aWorld({ jobs, limits: { total: 2, perProject: 2 } })).ready).toEqual(['b', 'c'])
  })

  it('refuses circles, through links and through waves', () => {
    const a = queued('a', 1, { after: ['b'] })
    const b = queued('b', 1, { after: ['c'] })
    expect(wouldLoop([a, b, queued('c')], queued('c', 1, { after: ['a'] }))).toBe(true)
    expect(wouldLoop([a, b, queued('c')], queued('c', 1))).toBe(false)
    expect(wouldLoop([queued('a', 1)], queued('a', 1, { after: ['a'] }))).toBe(true)
    // Wave 2 waits for wave 1, so a job of wave 1 cannot wait for one of wave 2.
    expect(wouldLoop([queued('a', 2)], queued('b', 1, { after: ['a'] }))).toBe(true)
    expect(wouldLoop([queued('a', 2, { projectId: P2 })], queued('b', 1, { after: ['a'] }))).toBe(false)
  })

  it('puts a job into the first wave that has not ended', () => {
    const waveIn = (jobs: Array<Job>, threads: Array<Thread> = []) =>
      openWave(P1, jobs, boardOf(aWorld({ jobs, threads })).views)
    expect(waveIn([])).toBe(1)
    expect(waveIn([queued('a', 3)])).toBe(3)
    expect(waveIn([running('a'), queued('b', 2)], [atWork('a')])).toBe(1)
    expect(waveIn([running('a', { wave: 4 })], [atWork('a')])).toBe(4)
    expect(waveIn([queued('a', 1, { projectId: P2 }), queued('b', 2)])).toBe(2)
    const landed = { at: T0, target: 'landing/2026-12-23', commit: 'c' } as unknown as Job['landed']
    const handedIn = { wave: 1, phase: { kind: 'handedIn' as const, at: T0 } }
    expect(waveIn([aJob('a', handedIn), queued('b', 2)])).toBe(1)
    expect(waveIn([aJob('a', { ...handedIn, landed }), queued('b', 2)])).toBe(2)
    expect(
      waveIn([
        aJob('a', {
          wave: 4,
          phase: { kind: 'finished', at: T0, how: 'accepted' }
        })
      ])
    ).toBe(1)
  })
})

describe('limits', () => {
  const going = (count: number, project = P1) =>
    Array.from({ length: count }, (_, index) => running(`${project}-${index}`, { projectId: project }))
  const threadsFor = (jobs: Array<Job>) => jobs.map((job) => atWork(job.id, { projectId: job.projectId }))

  it('starts no more than fit, in the factory and in a project', () => {
    const jobs = [...going(1), queued('a'), queued('b'), queued('c'), queued('d', 1, { projectId: P2 })]
    const world = aWorld({
      jobs,
      threads: threadsFor(going(1)),
      limits: { total: 3, perProject: 2 }
    })
    expect(stepsOf(world)).toEqual(['start a', 'start d'])
    expect(viewIn(world, 'b').reason).toEqual({
      kind: 'full',
      limit: 2,
      scope: 'project'
    })
    const full = aWorld({
      jobs,
      threads: threadsFor(going(1)),
      limits: { total: 1, perProject: 2 }
    })
    expect(stepsOf(full)).toEqual([])
    expect(viewIn(full, 'a').reason).toEqual({
      kind: 'full',
      limit: 1,
      scope: 'all'
    })
  })

  it('holds the limits against a job only while one of its threads works', () => {
    const requests = new Map([['s', [{ kind: 'question' as const, text: 'Which?', since: T0 }]]])
    const asks = subOf('s', 't-a', { turnStartedAt: T0 + 2 })
    const waits = { id: 'w', kind: 'tool' as const, toolId: null, name: 'mcp__mood-code__thread_wait', detail: '' }
    const world = (parent: Thread) =>
      aWorld({ jobs: [running('a')], threads: [parent, asks], requests, overLimitOf: () => 'time' as const })
    const works = world(atWork('a'))
    expect(viewIn(works, 'a')).toMatchObject({ group: 'needsYou', worksBeside: true })
    expect(stepsOf(works)).toEqual(['overLimit a'])
    for (const parent of [ended('a'), atWork('a', { items: [{ ...waits, output: null, isError: false }] })]) {
      expect(viewIn(world(parent), 'a').worksBeside).toBe(false)
      expect(stepsOf(world(parent))).toEqual([])
    }
  })

  it('gives the place of a job that asks to another one', () => {
    const requests = new Map([['t-a', [{ kind: 'question' as const, text: 'Which?', since: T0 }]]])
    const world = aWorld({
      jobs: [running('a'), queued('b')],
      threads: [atWork('a')],
      requests,
      limits: { total: 1, perProject: 1 }
    })
    expect(stepsOf(world)).toEqual(['start b'])
  })

  it('runs one job at a time in a folder without Git, even over a question', () => {
    const shared = { sharedProjects: new Set<string>([P1]) }
    expect(stepsOf(aWorld({ jobs: [queued('a'), queued('b')], ...shared }))).toEqual(['start a'])
    const thread = atWork('a', { worktree: undefined })
    const requests = new Map([['t-a', [{ kind: 'question' as const, text: 'Which?', since: T0 }]]])
    const world = aWorld({
      jobs: [running('a'), queued('b')],
      threads: [thread],
      requests,
      ...shared
    })
    expect(viewIn(world, 'b').reason).toEqual({
      kind: 'folderBusy',
      title: 'Job a'
    })
    expect(canStartAnyway(startWarnings(queued('b'), world))).toBe(false)
  })

  it('lets research read in a folder without Git beside the job that writes there, until it has to write too', () => {
    const shared = { sharedProjects: new Set<string>([P1]), threads: [atWork('a', { worktree: undefined })] }
    const question = queued('b', 1, { isReadOnly: true })
    expect(stepsOf(aWorld({ jobs: [running('a'), question, queued('c')], ...shared }))).toEqual(['start b'])
    const full = aWorld({ jobs: [running('a'), question], ...shared, limits: { total: 9, perProject: 1 } })
    expect(viewIn(full, 'b').reason).toMatchObject({ kind: 'full' })

    const move = { at: T0, why: '', findings: 'x' }
    const moving = running('b', { isReadOnly: true, move })
    const threads = [...shared.threads, ended('b', 'done', { worktree: undefined })]
    const world = aWorld({ jobs: [running('a'), moving], ...shared, threads })
    expect(viewIn(world, 'b').reason).toEqual({ kind: 'folderBusy', title: 'Job a' })
    expect(stepsOf(world)).toEqual([])
    expect(stepsOf({ ...world, sharedProjects: new Set() })).toEqual(['move b'])
    // Stopped by the user, it waits for them like any other job.
    const stopped = [...shared.threads, ended('b', 'stopped', { worktree: undefined })]
    expect(stepsOf({ ...world, sharedProjects: new Set(), threads: stopped })).toEqual([])
  })

  it('starts nothing by itself while paused, but says so and lets the user start', () => {
    const world = aWorld({ jobs: [queued('a')], isPaused: true })
    expect(stepsOf(world)).toEqual([])
    expect(viewIn(world, 'a').reason).toEqual({ kind: 'factoryPaused' })
    expect(startWarnings(queued('a'), world)).toEqual([])
  })

  it('warns about a full board and about jobs that come first, and does not count the job itself', () => {
    const jobs = [running('a'), queued('b', 2)]
    const world = aWorld({
      jobs,
      threads: [atWork('a')],
      limits: { total: 1, perProject: 1 }
    })
    const warnings = startWarnings(queued('b', 2), world)
    expect(warnings.map((warning) => warning.kind)).toEqual(['blocked', 'full'])
    expect(canStartAnyway(warnings)).toBe(true)
    expect(startWarnings(running('a'), world)).toEqual([])
  })
})

describe('an account at its usage limit', () => {
  const MINUTE = HOUR / 60
  const choice = {
    instanceId: 'claude:default',
    model: null,
    effort: null,
    fast: false,
    ultracode: false,
    access: 'auto' as const
  }
  const hit = (hitAt: number, resetsAt: number | null = null) =>
    ended('a', 'failed', {
      choice,
      limit: { hitAt, resetsAt, resumeAt: null }
    })
  const jobs = [running('a'), queued('b', 1), queued('c', 1), queued('d', 1, { projectId: P2 })]
  const readyAt = (now: number, threads: Array<Thread>, patch: Partial<JobsWorld> = {}) =>
    boardOf(
      aWorld({
        now,
        jobs,
        threads,
        limits: { total: 5, perProject: 5 },
        ...patch
      })
    ).ready

  it('starts nothing more there, then tries with one job', () => {
    const world = aWorld({ now: T0 + MINUTE, jobs, threads: [hit(T0)] })
    expect(boardOf(world).ready).toEqual([])
    expect(viewIn(world, 'b').reason).toEqual({
      kind: 'accountLimit',
      at: T0 + 30 * MINUTE
    })
    expect(viewIn(world, 'a')).toMatchObject({
      column: 'waiting',
      group: 'planned',
      holdsSlot: false
    })
    expect(factoryState(world, boardOf(world))).toMatchObject({
      kind: 'held',
      reason: { kind: 'accountLimit' }
    })
    expect(readyAt(T0 + 31 * MINUTE, [hit(T0)])).toEqual(['a'])
    // The same reset time again and again is no reset time.
    expect(readyAt(T0 + 5 * MINUTE, [hit(T0, T0 - MINUTE)])).toEqual([])
    expect(readyAt(T0 + 31 * MINUTE, [hit(T0, T0 + HOUR)])).toEqual([])
  })

  it('lets the others follow once a turn got through, and leaves other accounts alone', () => {
    const now = T0 + 40 * MINUTE
    const trying = (since: number) => atWork('a', { choice, turnStartedAt: now - since })
    const old = aThread('x', {
      choice,
      limit: { hitAt: T0, resetsAt: null, resumeAt: null }
    })
    expect(readyAt(now, [trying(MINUTE), old])).toEqual([])
    expect(readyAt(now, [trying(4 * MINUTE), old])).toEqual(['b', 'c', 'd'])
    const through = aThread('y', {
      choice,
      lastTurnStatus: 'done',
      lastTurnEndedAt: now - 1
    })
    expect(readyAt(now, [trying(MINUTE), old, through])).toEqual(['b', 'c', 'd'])
    const accountOf = (job: Job) => (job.projectId === P2 ? 'codex:default' : 'claude:default')
    expect(readyAt(T0 + MINUTE, [hit(T0)], { accountOf })).toEqual(['d'])
  })
})

describe('an account used beyond what the factory may use', () => {
  const high = { percent: 88, at: T0 + 3 * HOUR }

  it('starts, reviews and sends back nothing, and lets a running turn finish', () => {
    const isHigh = { highUsageOf: () => high, highUsageFor: () => high }
    const failed = { change: aChange(), check: aCheck('failed') }
    const world = aWorld({
      ...isHigh,
      limits: { total: 9, perProject: 9 },
      commandOf: () => 'pnpm test',
      jobs: [
        running('works'),
        queued('waits', null, { startAt: T0 }),
        running('broken', { recipe: 'standard', handIn: aHandIn(), ...failed }),
        running('unread', { recipe: 'standard', handIn: aHandIn(), change: aChange(), check: aCheck() })
      ],
      threads: [atWork('works'), ended('broken'), ended('unread')]
    })
    expect(viewIn(world, 'works').column).toBe('implementing')
    expect(viewIn(world, 'waits').reason).toEqual({ kind: 'usageHigh', ...high })
    expect(viewIn(world, 'broken')).toMatchObject({ group: 'planned', holdsSlot: false, reason: { kind: 'usageHigh' } })
    expect(viewIn(world, 'unread').reason).toEqual({ kind: 'reviewWaits', at: high.at })
    expect(stepsOf(world)).toEqual(['due waits'])
    expect(nextSteps(world).wakeAt).toBe(high.at)
    const after = { ...world, highUsageOf: () => null, highUsageFor: () => null }
    expect(stepsOf(after)).toEqual(['due waits', 'start waits', 'sendBack broken', 'review unread'])
  })
})

describe('a limit of its own', () => {
  const over = { overLimitOf: () => 'time' as const }

  it('stops an agent at work, but not one whose question waits for the user', () => {
    expect(stepsOf(aWorld({ ...over, jobs: [running('a')], threads: [atWork('a')] }))).toEqual(['overLimit a'])
    const asks = new Map([['t-a', [{ kind: 'question' as const, text: 'Which?', since: T0 }]]])
    expect(stepsOf(aWorld({ ...over, jobs: [running('a')], threads: [atWork('a')], requests: asks }))).toEqual([])
  })

  it('takes nothing from work that is handed in and good', () => {
    const job = running('a', { handIn: aHandIn(), change: aChange() })
    expect(stepsOf(aWorld({ ...over, jobs: [job], threads: [ended('a')] }))).toEqual(['handedIn a'])
  })
})

describe('time', () => {
  it('waits for its time, then starts, and is due from then on', () => {
    const job = queued('a', null, { startAt: T0 + 2 * HOUR })
    const early = aWorld({ jobs: [job] })
    expect(placeOf(job)).toEqual(['waiting', 'planned', 'planned'])
    expect(nextSteps(early)).toEqual({ steps: [], wakeAt: T0 + 2 * HOUR })
    expect(stepsOf({ ...early, now: T0 + 2 * HOUR })).toEqual(['due a', 'start a'])
  })

  it('starts late after a sleep, but not more than twelve hours', () => {
    const job = queued('a', null, { startAt: T0 })
    expect(stepsOf(aWorld({ jobs: [job], now: T0 + MISSED_AFTER_MS }))).toContain('start a')
    const missed = aWorld({ jobs: [job], now: T0 + MISSED_AFTER_MS + 1 })
    expect(stepsOf(missed)).toEqual([])
    expect(viewIn(missed, 'a')).toMatchObject({
      group: 'needsYou',
      reason: { kind: 'missed', at: T0 }
    })
  })

  it('never misses a time that came while it was held back', () => {
    const job = queued('a', null, { startAt: T0, isDue: true })
    const world = aWorld({ jobs: [job], now: T0 + 40 * HOUR, isPaused: true })
    expect(viewIn(world, 'a').reason).toEqual({ kind: 'factoryPaused' })
    expect(stepsOf({ ...world, isPaused: false })).toEqual(['start a'])
  })

  it('does not start at its time while another job comes first', () => {
    const jobs = [running('a'), queued('b', null, { startAt: T0, after: ['a'] })]
    const world = aWorld({ jobs, threads: [atWork('a')] })
    expect(stepsOf(world)).toEqual(['due b'])
    expect(viewIn(world, 'b').reason).toMatchObject({
      kind: 'blocked',
      wave: null,
      title: 'Job a'
    })
  })
})

describe('after a restart', () => {
  const cutOff = (interruptions: number) =>
    running('a', {
      phase: { kind: 'paused', at: T0 + 20, why: 'interrupted' },
      interruptions
    })

  it('goes on by itself once, before anything new', () => {
    const world = aWorld({
      jobs: [queued('b'), cutOff(1)],
      threads: [ended('a', 'stopped')],
      limits: { total: 1, perProject: 1 }
    })
    expect(stepsOf(world)).toEqual(['goOn a'])
    expect(viewIn(world, 'b').reason?.kind).toBe('full')
  })

  it('waits while the factory is paused, and asks the second time', () => {
    const world = aWorld({
      jobs: [cutOff(1)],
      threads: [ended('a', 'stopped')],
      isPaused: true
    })
    expect(stepsOf(world)).toEqual([])
    expect(viewIn(world, 'a')).toMatchObject({
      group: 'paused',
      reason: { kind: 'interrupted' }
    })
    expect(placeOf(cutOff(2), [ended('a', 'stopped')])).toEqual(['waiting', 'needsYou', 'interruptedAgain'])
    expect(stepsOf(aWorld({ jobs: [cutOff(2)], threads: [ended('a', 'stopped')] }))).toEqual([])
  })
})

describe('what comes next', () => {
  it('asks for a hand-in once and records one that came', () => {
    expect(stepsOf(aWorld({ jobs: [running('a')], threads: [ended('a')] }))).toEqual(['askHandIn a'])
    const asked = running('a', { handInAskedAt: T0 + 5 })
    expect(stepsOf(aWorld({ jobs: [asked], threads: [ended('a')] }))).toEqual([])
    const handed = running('a', { handIn: aHandIn(), change: aChange() })
    expect(stepsOf(aWorld({ jobs: [handed], threads: [ended('a')] }))).toEqual(['handedIn a'])
  })

  it('never starts a job twice', () => {
    const world = aWorld({ jobs: [queued('a')], launching: new Set(['a']) })
    expect(stepsOf(world)).toEqual([])
    expect(boardOf(world).ready).toEqual([])
    expect(stepsOf(aWorld({ jobs: [running('a')], threads: [atWork('a')] }))).toEqual([])
  })

  it('says why nothing starts', () => {
    const state = (patch: Partial<JobsWorld>) => {
      const world = aWorld(patch)
      return factoryState(world, boardOf(world))
    }
    expect(state({ isPaused: true })).toEqual({ kind: 'paused' })
    expect(state({ jobs: [aJob('a')] })).toEqual({ kind: 'empty' })
    expect(state({ jobs: [queued('a')] })).toEqual({
      kind: 'starting',
      title: 'Job a'
    })
    expect(state({ jobs: [queued('a', null, { startAt: T0 + 9 * HOUR })] })).toEqual({
      kind: 'planned',
      title: 'Job a',
      at: T0 + 9 * HOUR
    })
    const jobs = [running('a'), queued('b', 2)]
    expect(state({ jobs, threads: [atWork('a')] })).toMatchObject({
      kind: 'held',
      title: 'Job b'
    })
    const full = {
      jobs: [running('a'), queued('b')],
      threads: [atWork('a')],
      limits: { total: 1, perProject: 1 }
    }
    expect(state(full)).toEqual({ kind: 'full', limit: 1 })
  })
})
