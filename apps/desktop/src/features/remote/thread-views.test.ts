import { describe, expect, it } from 'vitest'
import type { PendingApproval } from '@/features/threads/types'
import type { SubThread } from '@/features/workspace/types'
import { APPROVAL_DETAIL_MAX_BYTES } from './constants'
import { toApprovalView, turnSubThreads } from './thread-views'

const TURN = 1_800_000_000_000

const sub = (patch: Partial<SubThread>): SubThread => ({
  id: 's',
  kind: 'subagent',
  title: 'Audit',
  description: '',
  status: 'running',
  createdAt: TURN + 1000,
  items: [],
  ...patch
})

describe('turnSubThreads', () => {
  it('counts the subagents the current turn started and how many still run', () => {
    const subThreads = [
      sub({ id: 'a' }),
      sub({ id: 'b', status: 'done' }),
      sub({ id: 'c', status: 'failed' }),
      sub({ id: 'd', status: 'stopped', createdAt: TURN })
    ]
    expect(turnSubThreads({ turnStartedAt: TURN, subThreads })).toEqual({ running: 1, started: 4 })
  })

  it('leaves out earlier turns and side chats', () => {
    const subThreads = [
      sub({ id: 'old', status: 'done', createdAt: TURN - 1 }),
      sub({ id: 'side', kind: 'side' }),
      sub({ id: 'now' })
    ]
    expect(turnSubThreads({ turnStartedAt: TURN, subThreads })).toEqual({ running: 1, started: 1 })
  })

  it('adds the sub-threads the turn started', () => {
    const child = {
      lastTurnStatus: null,
      parent: {
        threadId: 'p',
        depth: 1,
        workspace: 'own',
        reason: { provider: { kind: 'parent' }, account: { kind: 'onlyAccount' } }
      }
    } as const
    const children = [
      { ...child, createdAt: TURN + 5, turnStartedAt: TURN + 5 },
      { ...child, createdAt: TURN + 6, turnStartedAt: null, lastTurnStatus: 'done' },
      { ...child, createdAt: TURN - 5, turnStartedAt: TURN }
    ] as const
    expect(turnSubThreads({ turnStartedAt: TURN, subThreads: [sub({})] }, children)).toEqual({ running: 2, started: 3 })
    expect(turnSubThreads({ turnStartedAt: TURN, subThreads: [] }, children)).toEqual({ running: 1, started: 2 })
  })

  it('is null without a turn or when the turn started nothing', () => {
    expect(turnSubThreads({ turnStartedAt: null, subThreads: [sub({ status: 'done' })] })).toBeNull()
    expect(turnSubThreads({ turnStartedAt: TURN, subThreads: [sub({ createdAt: TURN - 5 })] })).toBeNull()
  })
})

describe('toApprovalView', () => {
  const approval = { requestId: 'r', kind: 'command', tool: 'Bash', detail: 'ls' } as PendingApproval

  it('says when the detail is cut short, and nothing otherwise', () => {
    expect(toApprovalView(approval)).toEqual(approval)
    const long = toApprovalView({ ...approval, detail: 'x'.repeat(APPROVAL_DETAIL_MAX_BYTES + 1) })
    expect(long.truncated).toBe(true)
    expect(long.detail).toHaveLength(APPROVAL_DETAIL_MAX_BYTES)
  })
})
