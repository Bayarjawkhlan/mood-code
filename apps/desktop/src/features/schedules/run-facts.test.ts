import { describe, expect, it, vi } from 'vitest'
import type { Thread } from '@/features/workspace/types'
import { activeAutomationOf } from './active'
import { runFacts } from './run-facts'
import { useSchedules } from './store'

vi.mock('@/lib/i18n', () => ({ activateLanguage: () => {}, translate: (text: unknown) => text }))

const thread = (id: string, patch: Partial<Thread> = {}) =>
  ({ id, turnStartedAt: null, lastTurnStatus: 'done', items: [], queue: [], turns: [], ...patch }) as unknown as Thread

describe('runFacts', () => {
  it('keeps nothing it does not know', () => {
    expect(runFacts([thread('a')], 'a', 0)).toMatchObject({ result: null, tokens: null, costUsd: null })
    expect(runFacts([], 'gone', 0)).toMatchObject({ result: null, tokens: null, costUsd: null })
  })
})

describe('runFacts of a run with a sub-thread', () => {
  const user = (id: string, sentAt: number, turn: object) => ({ kind: 'user', id, text: 'go', sentAt, turn })
  const edit = (id: string, path: string) => ({ kind: 'tool', id, name: 'Edit', detail: '', edits: [{ path }] })
  const items = (list: Array<object>) => ({ items: list }) as unknown as Partial<Thread>

  it('adds up what the whole tree used and counts each changed file once', () => {
    const root = thread('a', {
      ...items([
        user('u0', 5, { tokens: 1000, costUsd: 9 }),
        user('u1', 100, { tokens: 10, costUsd: 0.5 }),
        edit('e1', '/x/one.ts'),
        { kind: 'assistant', id: 'm1', text: '  All good.  ' }
      ]),
      worktree: { branch: 'auto/x', base: 'main', path: '/w', root: '/w' },
      pullRequests: [{ number: 7, url: 'https://github.com/rs/cors/pull/7', linkedAt: 120 }]
    } as unknown as Partial<Thread>)
    const child = thread('b', {
      ...items([user('u2', 110, { tokens: 5, costUsd: 0.25 }), edit('e2', '/x/one.ts'), edit('e3', '/x/two.ts')]),
      parent: { threadId: 'a' } as Thread['parent']
    })
    expect(runFacts([root, child], 'a', 100)).toEqual({
      result: 'All good.',
      tokens: 15,
      costUsd: 0.75,
      files: 2,
      branch: 'auto/x',
      pullRequest: { number: 7, url: 'https://github.com/rs/cors/pull/7' }
    })
  })
})

describe('activeAutomationOf', () => {
  const link = { scheduleId: 's1', role: 'run' } as const
  const withRun = (status: string) =>
    useSchedules.setState({ schedules: [{ id: 's1', history: [{ id: 'r', threadId: 'a', status }] }] as never })

  it('gives the rules of an automation only to its own run, and only while it goes', () => {
    withRun('running')
    expect(activeAutomationOf(thread('a', { schedule: link }))?.id).toBe('s1')
    expect(activeAutomationOf(thread('a', { schedule: { scheduleId: 's1', role: 'improve' } }))).toBeFalsy()
    expect(activeAutomationOf(thread('other', { schedule: link }))).toBeFalsy()
    expect(activeAutomationOf(thread('a'))).toBeFalsy()
    withRun('done')
    expect(activeAutomationOf(thread('a', { schedule: link }))).toBeFalsy()
  })
})
