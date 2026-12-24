import { describe, expect, it } from 'vitest'
import { aPrompt } from '@/features/orchestration/fixtures'
import type { Thread } from '@/features/workspace/types'
import { awayReport, hasNews } from './away'
import { boardOf } from './engine'
import { spentIn } from './facts'
import { HOUR, T0, aHandIn, aJob, aWorld, ended, queued, running, threadOf } from './fixtures'
import type { Job, JobWait, Night } from './types'

const report = (jobs: ReadonlyArray<Job>, threads: Array<ReturnType<typeof ended>> = [], nights: Array<Night> = []) => {
  const world = aWorld({ now: T0 + HOUR, jobs, threads })
  return awayReport({ from: T0, now: world.now, jobs, views: boardOf(world).views, nights, threads })
}

const done = (id: string, patch: Partial<Job> = {}) =>
  running(id, { phase: { kind: 'handedIn', at: T0 + 20 }, handIn: aHandIn(), ...patch })

const aNight = (patch: Partial<Night> = {}): Night => ({
  projectId: 'p1',
  branch: 'landing/1',
  base: 'main',
  at: T0,
  lastAt: T0,
  finish: null,
  ...patch
})

describe('awayReport', () => {
  it('sends the user first to the job that holds the others back', () => {
    const jobs = [done('a'), running('b'), queued('c', 2)]
    const { ready, needsYou, next } = report(jobs, [ended('a'), ended('b', 'failed')])
    expect(ready.map(({ id }) => id)).toEqual(['a'])
    expect(needsYou.map(({ job }) => job.id)).toEqual(['b'])
    expect(next).toMatchObject({ kind: 'job', why: 'needsYou', job: { id: 'b' } })
  })

  it('counts what was merged apart from what waits, and offers the landing branch', () => {
    const landed = { from: 'x', commit: 'y', at: T0 + 30, target: 'landing/1' }
    const {
      ready,
      landed: merged,
      next
    } = report([done('a', { landed }), done('b')], [ended('a'), ended('b')], [aNight()])
    expect(merged.map(({ id }) => id)).toEqual(['a'])
    expect(ready.map(({ id }) => id)).toEqual(['b'])
    expect(next?.kind).toBe('night')
  })

  it('has nothing to say about an empty board', () => {
    expect(report([])).toMatchObject({ ready: [], needsYou: [], landed: [], added: 0, next: null })
  })
})

describe('hasNews', () => {
  it('leaves out what the user did', () => {
    const own = aJob('a', { timeline: [{ at: T0 + 5, kind: 'queued', text: null }] })
    expect(hasNews([own], T0)).toBe(false)
    expect(hasNews([{ ...own, timeline: [{ at: T0 + 5, kind: 'started', text: null }] }], T0)).toBe(true)
    expect(hasNews([{ ...own, timeline: [{ at: T0 - 5, kind: 'started', text: null }] }], T0)).toBe(false)
  })
})

describe('spentIn', () => {
  it('clips the time of a turn that began before, and counts each job on its own', () => {
    const turn = (sentAt: number, durationMs: number, costUsd: number | null) =>
      threadOf('a', { items: [aPrompt('x', { sentAt, turn: { durationMs, tokens: 10, costUsd } as never })] })
    const alone = (thread: Thread, waits: Array<JobWait> = []) => ({ tree: [thread], waits })
    const span = { from: T0, to: T0 + HOUR }
    expect(spentIn([alone(turn(T0, 300, 2), [{ from: T0 + 50, to: T0 + 250 }])], span).workedMs).toBe(100)
    expect(spentIn([alone(turn(T0 - 100, 300, 2))], span)).toEqual({ workedMs: 200, tokens: 10, costUsd: 2 })
    expect(spentIn([alone(turn(T0 - 300, 100, 2))], span)).toEqual({ workedMs: 0, tokens: null, costUsd: null })
    expect(spentIn([alone(turn(T0, 100, 1)), alone(turn(T0, 100, null))], span)).toEqual({
      workedMs: 200,
      tokens: 20,
      costUsd: 1
    })
  })
})
