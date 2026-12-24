import '@/lib/page-stub'
import { expect, it } from 'vitest'
import { P1, aJob } from './fixtures'
import { firstTeam, inShownOrder, isLinearOnBoard, issuesOnBoard, projectOfTeam } from './issues'
import { prMentionOf } from './ship'
import type { JobSource } from './types'

const linear = (url: string, key = 'ENG-12'): JobSource => ({ kind: 'task', tracker: 'linear', key, url })

const URL = 'https://linear.app/acme/issue/ENG-12/fix-the-login'

it('knows an issue on the board by its workspace and key, whatever its title is now', () => {
  const onBoard = issuesOnBoard([
    aJob('a', { source: linear(URL) }),
    aJob('b', { source: { kind: 'issue', number: 4, url: 'https://github.com/a/b/issues/4' } }),
    aJob('c', {
      source: linear('https://linear.app/acme/issue/ENG-13/done', 'ENG-13'),
      phase: { kind: 'finished', at: 1, how: 'merged' }
    }),
    aJob('d', { source: { kind: 'thread', threadId: 't', title: 'T' } })
  ])
  const has = (url: string) => isLinearOnBoard(onBoard, { id: 'u12', url })
  expect(has('https://linear.app/acme/issue/ENG-12/another-title')).toBe(true)
  expect(has('https://linear.app/Acme/issue/ENG-12')).toBe(true)
  expect(has('https://linear.app/other/issue/ENG-12/fix-the-login')).toBe(false)
  expect(has('https://linear.app/acme/issue/ENG-1/fix-the-login')).toBe(false)
  // Finished, like the GitHub check.
  expect(has('https://linear.app/acme/issue/ENG-13/done')).toBe(false)
  expect(onBoard.has('https://github.com/a/b/issues/4')).toBe(true)
  expect(onBoard.size).toBe(2)
})

it('knows an issue that moved to another team or whose workspace has another name now', () => {
  const kept: JobSource = { kind: 'task', tracker: 'linear', id: 'u12', key: 'ENG-12', url: URL }
  const onBoard = issuesOnBoard([aJob('a', { source: kept })])
  expect(isLinearOnBoard(onBoard, { id: 'u12', url: 'https://linear.app/acme/issue/OPS-3/fix-the-login' })).toBe(true)
  expect(isLinearOnBoard(onBoard, { id: 'u12', url: 'https://linear.app/new-name/issue/ENG-12' })).toBe(true)
  expect(isLinearOnBoard(onBoard, { id: 'u13', url: URL })).toBe(false)
})

it('adds what was picked in the order it is shown', () => {
  expect(inShownOrder([5, 1, 9, 3], [1, 2, 3, 4, 5])).toEqual([9, 1, 3, 5])
  expect(inShownOrder([], [1])).toEqual([])
})

it('names the issue in the pull request without closing it', () => {
  expect(prMentionOf(aJob('a', { title: 'Fix it', source: linear(URL) }))).toEqual({
    title: 'Fix it',
    line: `For ENG-12: ${URL}`
  })
  const github = { kind: 'issue' as const, number: 4, url: 'https://github.com/a/b/issues/4' }
  expect(prMentionOf(aJob('a', { source: github }))?.line).toBe('For https://github.com/a/b/issues/4')
  expect(prMentionOf(aJob('a'))).toBeNull()
})

it('starts with the team of the project and remembers the project of a team', () => {
  const teams = [
    { id: 't1', key: 'ENG', name: 'Engineering' },
    { id: 't2', key: 'OPS', name: 'Operations' }
  ]
  expect(projectOfTeam({ t2: P1 }, 't2')).toBe(P1)
  expect(projectOfTeam({ t2: P1 }, 't1')).toBeNull()
  expect(firstTeam(teams, { t2: P1 }, P1)?.id).toBe('t2')
  expect(firstTeam(teams, {}, P1)?.id).toBe('t1')
  expect(firstTeam([], {}, P1)).toBeNull()
})
