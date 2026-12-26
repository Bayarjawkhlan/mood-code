import type { JobBoardState, JobCard, JobDetail } from '@mood-code/protocol'
import { beforeEach, describe, expect, it } from 'vitest'

import {
  ALL_PROJECTS,
  addFinishedJobs,
  changeJobs,
  resetJobs,
  setJobBoard,
  setJobDetail,
  setJobGone,
  useJobs
} from './jobs'

const card = (id: string, patch: Partial<JobCard> = {}) =>
  ({ id, title: id, projectId: 'p1', column: 'pending', group: null, ...patch }) as JobCard
const finished = (id: string, projectId = 'p1') => card(id, { projectId, column: 'done', group: 'finished' })
const board = (count: number, needsYou = 0) => ({ counts: { finished: count, needsYou } }) as JobBoardState
const pages = () => useJobs.getState().finished

describe('jobs store', () => {
  beforeEach(resetJobs)

  it('puts changed cards in, takes deleted ones out and keeps the state when none is sent', () => {
    setJobBoard(board(0, 1), [card('a'), card('b')], 0)
    changeJobs([card('b', { title: 'new' }), card('c')], ['a'], null)
    const { cards, board: kept, gone } = useJobs.getState()
    expect(Object.values(cards).map(({ title }) => title)).toEqual(['new', 'c'])
    expect(kept?.counts.needsYou).toBe(1)
    expect(gone).toEqual({ a: true })
    changeJobs([], [], board(0, 4))
    expect(useJobs.getState().board?.counts.needsYou).toBe(4)
  })

  it('changes the card of an open job with the board', () => {
    setJobDetail({ card: card('a'), description: 'text' } as JobDetail)
    changeJobs([card('a', { title: 'new' })], [], null)
    expect(useJobs.getState().details.a).toMatchObject({ card: { title: 'new' }, description: 'text' })
    setJobGone('a')
    expect(useJobs.getState().details.a).toBeUndefined()
  })

  it('never skips a finished job when an earlier one leaves the list', () => {
    setJobBoard(board(5), [finished('a'), finished('b'), finished('c', 'p2')], 0)
    expect(pages()[ALL_PROJECTS]).toEqual({ read: 3, hasMore: true })
    addFinishedJobs('p2', 0, [finished('c', 'p2')], true)
    changeJobs([card('a', { column: 'implementing' })], ['c'], null)
    expect(pages()).toEqual({ [ALL_PROJECTS]: { read: 1, hasMore: true }, p2: { read: 0, hasMore: true } })
  })

  it('stops paging on an empty page', () => {
    setJobBoard(board(9), [finished('a')], 0)
    addFinishedJobs(ALL_PROJECTS, 1, [], true)
    expect(pages()[ALL_PROJECTS]).toEqual({ read: 1, hasMore: false })
  })
})
