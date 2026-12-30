import { describe, expect, it } from 'vitest'
import type { ProjectId } from '@/features/workspace/types'
import { isWorktreePinned, parseRail, useRail } from './store'

const projects = [{ id: 'p1' as ProjectId }]
const EMPTY = {
  expandedProjects: [],
  foldedBranches: [],
  hiddenOpen: false,
  hiddenRemote: {},
  openBots: [],
  botsBy: 'recent',
  botsByHand: [],
  projectsByHand: [],
  pinnedWorktrees: [],
  pinOrder: { keys: [], at: 0 },
  settledOpen: true,
  musicOpen: false,
  foldedSections: []
}

describe('parseRail', () => {
  it('starts folded for a state saved before it, or a broken one', () => {
    for (const raw of [undefined, null, 'x', [], { expandedProjects: 'p1', foldedBranches: 3, hiddenOpen: 1 }]) {
      expect(parseRail(raw, projects, [])).toEqual(EMPTY)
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
      projects,
      []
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
    const saved = parseRail({ openBots: ['b1', 'b1', 4], botsBy: 'hand', botsByHand: ['b2', 'b1'] }, projects, [])
    expect(saved).toMatchObject({ openBots: ['b1'], botsBy: 'hand', botsByHand: ['b2', 'b1'] })
    expect(parseRail({ botsBy: 'size', botsByHand: 'b1' }, projects, [])).toMatchObject({
      botsBy: 'recent',
      botsByHand: [],
      projectsByHand: []
    })
  })

  it('remembers that the Settled list was folded', () => {
    expect(parseRail({ settledOpen: false }, projects, []).settledOpen).toBe(false)
  })

  it('remembers the folded sections it knows', () => {
    const { foldedSections } = parseRail({ foldedSections: ['projects', 'bots', 'bots', 'gone', 3] }, projects, [])
    expect(foldedSections).toEqual(['bots', 'projects'])
    expect(parseRail({ foldedSections: 'bots' }, projects, []).foldedSections).toEqual([])
  })
})

describe('sections', () => {
  it('goes back to the first rows when it is folded, and opens to show every row', () => {
    const { toggleSection, showWholeSection } = useRail.getState()
    showWholeSection('bots')
    toggleSection('bots')
    expect(useRail.getState()).toMatchObject({ foldedSections: ['bots'], wholeSections: [] })
    showWholeSection('bots')
    expect(useRail.getState()).toMatchObject({ foldedSections: [], wholeSections: ['bots'] })
  })
})

describe('worktree pins', () => {
  const worktree = { base: 'main', branch: 'b', path: '/w/app', root: '/w' }

  it('pins once, and drops the pin of a worktree that is gone by its root', () => {
    const { pinWorktree, dropWorktreePin } = useRail.getState()
    pinWorktree('p1', worktree)
    pinWorktree('p1', worktree)
    pinWorktree('p1', null)
    expect(useRail.getState().pinnedWorktrees).toHaveLength(2)
    expect(isWorktreePinned('/w')).toBe(true)
    dropWorktreePin('/w')
    expect(isWorktreePinned('/w')).toBe(false)
    expect(useRail.getState().pinnedWorktrees.map((pin) => pin.worktree)).toEqual([null])
  })
})
