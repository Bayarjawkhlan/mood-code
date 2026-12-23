import { describe, expect, it } from 'vitest'
import type { Thread } from '@/features/workspace/types'
import { JOB_COLUMNS } from './constants'
import { boardOf } from './engine'
import type { JobsWorld } from './engine'
import { T0, aChange, aHandIn, aJob, aWorld, atWork, ended, queued, running } from './fixtures'
import { planMove, reorder } from './moves'
import type { Job } from './types'

const movesOf = (job: Job, threads: Array<Thread> = [], patch: Partial<JobsWorld> = {}) => {
  const world = aWorld({ jobs: [job], threads, ...patch })
  const context = { world, board: boardOf(world) }
  return Object.fromEntries(JOB_COLUMNS.map((to) => [to, planMove(job, to, context)]))
}

const start = { kind: 'start', warnings: [] }
const goOn = { kind: 'goOn', warnings: [] }
const none = { kind: 'none' }

describe('planMove', () => {
  it('queues, starts or closes a job that never ran', () => {
    expect(movesOf(aJob('a'))).toEqual({
      pending: none,
      waiting: { kind: 'queue' },
      implementing: start,
      done: { kind: 'close', hasWork: false }
    })
    expect(movesOf(queued('a'))).toEqual({
      pending: { kind: 'unqueue', keepsWork: false },
      waiting: none,
      implementing: start,
      done: { kind: 'close', hasWork: false }
    })
  })

  it('pauses a running job, and asks before anything that ends it', () => {
    expect(movesOf(running('a'), [atWork('a')])).toEqual({
      pending: { kind: 'giveUp' },
      waiting: { kind: 'pause' },
      implementing: none,
      done: { kind: 'finish' }
    })
  })

  it('goes on with a paused or failed job in its own thread', () => {
    const paused = running('a', {
      phase: { kind: 'paused', at: T0 + 20, why: 'user' }
    })
    const moves = {
      pending: { kind: 'unqueue', keepsWork: true },
      waiting: none,
      implementing: goOn,
      done: { kind: 'close', hasWork: true }
    }
    expect(movesOf(paused, [ended('a', 'stopped')])).toEqual(moves)
    expect(movesOf(running('a'), [ended('a', 'failed')])).toEqual(moves)
    expect(movesOf(running('a', { handInAskedAt: T0 }), [ended('a')])).toEqual(moves)
  })

  it('never answers a question', () => {
    const requests = new Map([['t-a', [{ kind: 'question' as const, text: 'Which?', since: T0 }]]])
    expect(movesOf(running('a'), [atWork('a')], { requests })).toEqual({
      pending: { kind: 'giveUp' },
      waiting: none,
      implementing: { kind: 'answerFirst' },
      done: { kind: 'finish' }
    })
  })

  it('opens finished work again or copies it', () => {
    const done = running('a', {
      phase: { kind: 'handedIn', at: T0 },
      handIn: aHandIn(),
      change: aChange()
    })
    expect(movesOf(done, [ended('a')])).toEqual({
      pending: { kind: 'copy', to: 'pending' },
      waiting: { kind: 'copy', to: 'waiting' },
      implementing: { kind: 'reopen' },
      done: none
    })
    expect(movesOf(done).implementing).toEqual({ kind: 'copy', to: 'waiting' })
    const closed = aJob('a', {
      phase: { kind: 'finished', at: T0, how: 'notNeeded' }
    })
    expect(movesOf(closed).implementing).toEqual(start)
  })

  it('starts nothing on an agent that is still stopping', () => {
    const job = running('a', {
      phase: { kind: 'paused', at: T0 + 5, why: 'user' }
    })
    expect(movesOf(job, [atWork('a')], { now: T0 + 6 }).implementing).toEqual(none)
  })

  it('says what speaks against a start', () => {
    const limits = { total: 1, perProject: 1 }
    const world = aWorld({
      jobs: [running('a'), queued('b', 2)],
      threads: [atWork('a')],
      limits
    })
    const move = planMove(queued('b', 2), 'implementing', {
      world,
      board: boardOf(world)
    })
    expect(move.kind === 'start' && move.warnings.map((warning) => warning.kind)).toEqual(['blocked', 'full'])
  })
})

describe('reorder', () => {
  it('places before another card or at the end', () => {
    expect(reorder(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b'])
    expect(reorder(['a', 'b', 'c'], 'a', null)).toEqual(['b', 'c', 'a'])
    expect(reorder(['a', 'b'], 'new', 'b')).toEqual(['a', 'new', 'b'])
    expect(reorder(['a', 'b'], 'a', 'a')).toEqual(['a', 'b'])
  })
})
