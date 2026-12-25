import type { JobBoardState, JobCard, JobStageView } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { type BoardRow, boardRows, columnCounts, foundRows, hasBegun, stageNow } from './board'

const card = (id: string, patch: Partial<JobCard> = {}) =>
  ({ id, title: id, projectId: 'p1', column: 'waiting', group: null, wave: null, sort: [0, 0, 0], ...patch }) as JobCard

const names = (rows: BoardRow[]) =>
  rows.map((row) => (row.type === 'heading' ? `${row.group}${row.wave || ''} ${row.count}` : row.key))

const all = { projectId: null, finished: undefined, total: null }

describe('boardRows', () => {
  it('shows what needs you first, then the waves in order, planned and paused', () => {
    const cards = [
      card('paused', { group: 'paused' }),
      card('second', { group: 'wave', wave: 2 }),
      card('planned', { group: 'planned' }),
      card('late', { group: 'wave', wave: 1, sort: [2, 0, 0] }),
      card('early', { group: 'wave', wave: 1, sort: [1, 9, 0] }),
      card('stuck', { group: 'needsYou' }),
      card('elsewhere', { column: 'pending' })
    ]
    expect(names(boardRows(cards, 'waiting', all))).toEqual([
      'needsYou 1',
      'stuck',
      'wave1 2',
      'early',
      'late',
      'wave2 1',
      'second',
      'planned 1',
      'planned',
      'paused 1',
      'paused'
    ])
  })

  it('keeps one project and gives a column without groups no heading', () => {
    const cards = [card('a', { column: 'pending' }), card('b', { column: 'pending', projectId: 'p2' })]
    expect(names(boardRows(cards, 'pending', { ...all, projectId: 'p2' }))).toEqual(['b'])
  })

  it('holds a finished job back until the ones before it were read', () => {
    const done = (id: string, at: number) => card(id, { column: 'done', group: 'finished', sort: [-at, 0, 0] })
    const cards = [done('new', 9), done('older', 8), done('ancient', 1)]
    const paged = { ...all, finished: { read: 2, hasMore: true } }
    expect(names(boardRows(cards, 'done', { ...paged, total: 300 }))).toEqual(['finished 300', 'new', 'older'])
    expect(names(boardRows(cards, 'done', paged))[0]).toBe('finished 2+')
    expect(boardRows(cards, 'done', { ...all, finished: { read: 2, hasMore: false } })).toHaveLength(4)
  })
})

describe('columnCounts', () => {
  const board = {
    counts: { pending: 4, waiting: 9, implementing: 2, needsYou: 3, toReview: 5, finished: 300 }
  } as JobBoardState

  it('takes the desktop’s counts, and counts by itself for one project', () => {
    expect(columnCounts(board, [], { projectId: null, hasMore: true })).toMatchObject({ waiting: '9', done: '305' })
    const cards = [card('a'), card('b', { projectId: 'p2' }), card('c', { column: 'done', group: 'finished' })]
    expect(columnCounts(board, cards, { projectId: 'p1', hasMore: true })).toMatchObject({ waiting: '1', done: '1+' })
  })
})

describe('foundRows', () => {
  it('joins title matches with what the desktop found in the text, by column', () => {
    const cards = { a: card('a', { title: 'Fix login' }), b: card('b', { column: 'done' }), c: card('c') }
    const rows = foundRows(cards, ' LOGIN ', { ids: ['b'], projectId: null })
    expect(rows.map(({ key }) => key)).toEqual(['column:waiting', 'a', 'column:done', 'b'])
    expect(foundRows(cards, ' ', { ids: ['b'], projectId: null })).toEqual([])
  })
})

describe('stages', () => {
  const stages = (...states: JobStageView['state'][]) =>
    states.map((state): JobStageView => ({ stage: 'build', label: state, state }))

  it('names the stage a job stands at', () => {
    expect(stageNow(stages('done', 'stuck', 'ahead'))?.label).toBe('stuck')
    expect(stageNow(stages('done', 'done'))).toBeNull()
    expect(hasBegun(stages('skipped', 'ahead'))).toBe(false)
    expect(hasBegun(stages('now', 'ahead'))).toBe(true)
  })
})
