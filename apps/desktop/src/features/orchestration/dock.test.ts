import { describe, expect, it } from 'vitest'
import { dockCounts, dockRows, elapsedOf } from './dock'
import { T0, aQuestion, aSub, aThread, waitingSub } from './fixtures'
import type { OpenRequests } from './states'

const nothingOpen = (): OpenRequests => ({ approval: undefined, input: undefined })

describe('the dock', () => {
  const threads = [
    aThread('p', { items: [aQuestion('q1', 'asks')] }),
    aSub('done', { lastTurnStatus: 'done', createdAt: T0 }),
    aSub('works', { turnStartedAt: T0, createdAt: T0 + 1 }),
    waitingSub('waits', {}, T0 + 2),
    aSub('failed', { lastTurnStatus: 'done', report: { status: 'failed', summary: '' }, createdAt: T0 + 3 }),
    aSub('asks', { lastTurnStatus: 'done', createdAt: T0 + 4 }),
    aSub('needs', { turnStartedAt: T0, createdAt: T0 + 5 }),
    aSub('closed', { lastTurnStatus: 'done', settledAt: T0 }),
    aThread('other')
  ]
  const approval = { requestId: '1', kind: 'command' as const, tool: 'Bash', detail: 'ls' }
  const rows = dockRows(threads, 'p', (id) => (id === 'needs' ? { approval, input: undefined } : nothingOpen()), T0)

  it('puts rows that need an answer first and leaves out closed ones', () => {
    expect(rows.map((row) => row.thread.id)).toEqual(['asks', 'needs', 'failed', 'works', 'waits', 'done'])
  })

  it('counts by state in the same order', () => {
    expect(dockCounts(rows)).toEqual([
      { group: 'needsAnswer', count: 2 },
      { group: 'failed', count: 1 },
      { group: 'working', count: 1 },
      { group: 'waiting', count: 1 },
      { group: 'completed', count: 1 }
    ])
  })
})

it('counts a running turn up and keeps a finished one still', () => {
  expect(elapsedOf(aSub('a', { turnStartedAt: T0 }), T0 + 5000)).toBe(5000)
  expect(elapsedOf(aSub('a', { lastTurnDurationMs: 700 }), T0 + 5000)).toBe(700)
  expect(elapsedOf(aSub('a'), T0)).toBeNull()
})
