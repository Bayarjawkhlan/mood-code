import { describe, expect, it } from 'vitest'
import { boardColumns, matchesSearch, placeOf, stepTarget } from './board'
import { boardOf } from './engine'
import { P1, P2, aJob, aWorld, queued } from './fixtures'

const jobs = [
  aJob('p1', { order: 2 }),
  aJob('p2', { order: 1, title: 'Größe ändern', projectId: P2 }),
  queued('w2', 2, { order: 0 }),
  queued('w1b', 1, { order: 4 }),
  queued('w1a', 1, { order: 3 }),
  aJob('old', { phase: { kind: 'finished', at: 10, how: 'notNeeded' } }),
  aJob('new', { phase: { kind: 'finished', at: 20, how: 'notNeeded' } })
]

const everything = { projectId: null, search: '' }

const columnsOf = (filter = everything as { projectId: string | null; search: string }) =>
  boardColumns(jobs, boardOf(aWorld({ jobs, isPaused: true })).views, filter)

const idsOf = (columns: ReturnType<typeof columnsOf>) =>
  columns.map((column) => column.groups.map((group) => [group.key, ...group.jobs.map(({ job }) => job.id)]))

describe('the board', () => {
  it('groups the columns and orders each group', () => {
    expect(idsOf(columnsOf())).toEqual([
      [['all', 'p2', 'p1']],
      [
        ['wave-1', 'w1a', 'w1b'],
        ['wave-2', 'w2']
      ],
      [],
      [['finished', 'new', 'old']]
    ])
    expect(columnsOf().map((column) => column.count)).toEqual([2, 3, 0, 2])
  })

  it('filters by project and by words, without accents', () => {
    expect(idsOf(columnsOf({ projectId: P1, search: '' }))[0]).toEqual([['all', 'p1']])
    expect(idsOf(columnsOf({ projectId: null, search: 'ANDERN grosse' }))[0]).toEqual([])
    expect(idsOf(columnsOf({ projectId: null, search: 'andern größe' }))[0]).toEqual([['all', 'p2']])
    expect(matchesSearch(['Fix the login'], '')).toBe(true)
  })
})

describe('carrying a card with the keyboard', () => {
  const columns = columnsOf()

  it('starts from its own place and steps through the places in its column', () => {
    const start = placeOf(columns, 'w1a')
    expect(start).toEqual({ column: 'waiting', groupKey: 'wave-1', beforeId: 'w1b' })
    if (!start) return
    const down = stepTarget(columns, 'w1a', start, 'ArrowDown')
    expect(down).toEqual({ column: 'waiting', groupKey: 'wave-1', beforeId: null })
    const nextWave = stepTarget(columns, 'w1a', down, 'ArrowDown')
    expect(nextWave).toEqual({ column: 'waiting', groupKey: 'wave-2', beforeId: 'w2' })
    expect(stepTarget(columns, 'w1a', nextWave, 'ArrowUp')).toEqual(down)
  })

  it('goes sideways by whole columns and stops at the edges', () => {
    const start = { column: 'implementing', groupKey: null, beforeId: null } as const
    const right = stepTarget(columns, 'w1a', start, 'ArrowRight')
    expect(right.column).toBe('done')
    expect(stepTarget(columns, 'w1a', right, 'ArrowRight')).toEqual(right)
    expect(stepTarget(columns, 'w1a', right, 'ArrowDown')).toEqual(right)
  })
})
