import { describe, expect, it } from 'vitest'
import { HOUR, aHandIn, aJob } from './fixtures'
import { insightOf } from './insight'
import type { Job, JobEventKind } from './types'

// A Wednesday.
const NOW = new Date(2026, 11, 23, 12).getTime()
const DAY = 24 * HOUR

const done = (id: string, at: number, events: Array<JobEventKind>, patch: Partial<Job> = {}) =>
  aJob(id, {
    phase: { kind: 'finished', at, how: 'merged' },
    startedAt: at - 30 * HOUR,
    endedAt: at - HOUR,
    facts: { added: 0, removed: 0, files: 0, tokens: null, costUsd: null, workedMs: 2 * HOUR },
    timeline: events.map((kind) => ({ at, kind, text: null })),
    ...patch
  })

const insight = (jobs: ReadonlyArray<Job>) =>
  insightOf({ jobs, views: new Map(), agentOf: ({ choice }) => choice?.instanceId ?? null, now: NOW })

describe('insightOf', () => {
  it('puts each finished job in the week it was finished', () => {
    const sunday = new Date(2026, 11, 20, 23, 59).getTime()
    const monday = new Date(2026, 11, 21, 0, 0).getTime()
    const { weeks, total } = insight([
      done('a', NOW, []),
      done('b', monday, []),
      done('c', sunday, []),
      done('d', NOW - 90 * DAY, [])
    ])
    expect(weeks).toHaveLength(8)
    expect(weeks.slice(-2).map(({ count }) => count)).toEqual([1, 2])
    expect(total.count).toBe(3)
  })

  it('leaves out jobs that were closed without their work', () => {
    const closed = done('a', NOW, [], { phase: { kind: 'finished', at: NOW, how: 'notNeeded' } })
    expect(insight([closed, aJob('b', { handIn: aHandIn() })]).total.count).toBe(0)
  })

  it('counts as passed first time only what was judged and never sent back', () => {
    const { total } = insight([
      done('a', NOW, ['checkPassed', 'reviewPassed']),
      done('b', NOW, ['checkFailed', 'sentBack', 'checkPassed']),
      done('c', NOW, ['checkPassed', 'reopened']),
      done('d', NOW, ['handedIn'])
    ])
    expect(total).toMatchObject({ count: 4, judged: 3, firstTime: 1, medianMs: 2 * HOUR, averageCost: null })
  })

  it('splits by recipe and leaves unknown costs out of the average', () => {
    const facts = (costUsd: number | null) => ({ added: 0, removed: 0, files: 0, tokens: null, costUsd, workedMs: 0 })
    const { byRecipe } = insight([
      done('a', NOW, [], { recipe: 'standard', facts: facts(2) }),
      done('b', NOW, [], { recipe: 'standard', facts: facts(null) }),
      done('c', NOW, [], { recipe: 'quick', facts: facts(1) })
    ])
    expect(byRecipe.map(({ id, stats }) => [id, stats.count, stats.averageCost])).toEqual([
      ['standard', 2, 2],
      ['quick', 1, 1]
    ])
  })
})
