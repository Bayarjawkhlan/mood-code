import { describe, expect, it } from 'vitest'
import type { ProjectId } from '@/features/workspace/types'
import { parseRail } from './store'

const projects = [{ id: 'p1' as ProjectId }]
const EMPTY = {
  expandedProjects: [],
  foldedBranches: [],
  hiddenOpen: false,
  hiddenRemote: {},
  openBots: [],
  botsBy: 'recent',
  botsByHand: [],
  projectsByHand: []
}

describe('parseRail', () => {
  it('starts folded for a state saved before it, or a broken one', () => {
    for (const raw of [undefined, null, 'x', [], { expandedProjects: 'p1', foldedBranches: 3, hiddenOpen: 1 }]) {
      expect(parseRail(raw, projects)).toEqual(EMPTY)
    }
  })

  it('keeps known, remote and no-project keys once', () => {
    const saved = parseRail(
      {
        expandedProjects: ['p1', 'p1', 'gone', 'none', 'env~p9', 7],
        foldedBranches: ['p1//w/a', 'p1/', 'gone//w/b', '/w/c', 'p1'],
        hiddenOpen: true,
        hiddenRemote: { 'env~p9': 5, 'env~p8': 'x', p1: 5, 'env~p7': null }
      },
      projects
    )
    expect(saved).toEqual({
      ...EMPTY,
      expandedProjects: ['p1', 'none', 'env~p9'],
      foldedBranches: ['p1//w/a', 'p1/'],
      hiddenOpen: true,
      hiddenRemote: { 'env~p9': 5 }
    })
  })

  it('keeps the bots that are open and their order, and falls back for a broken one', () => {
    const saved = parseRail({ openBots: ['b1', 'b1', 4], botsBy: 'hand', botsByHand: ['b2', 'b1'] }, projects)
    expect(saved).toMatchObject({ openBots: ['b1'], botsBy: 'hand', botsByHand: ['b2', 'b1'] })
    expect(parseRail({ botsBy: 'size', botsByHand: 'b1' }, projects)).toMatchObject({
      botsBy: 'recent',
      botsByHand: [],
      projectsByHand: []
    })
  })
})
