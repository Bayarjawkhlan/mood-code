import type { ThreadSummary } from '@mood-code/protocol'
import { beforeEach, describe, expect, it } from 'vitest'

import { removeThread, resetThreads, setBotThreads, setThreads, upsertThread, useThreads } from './threads'

const thread = (id: string, patch: Partial<ThreadSummary> = {}): ThreadSummary => ({
  id,
  projectId: null,
  title: id,
  agent: 'claude',
  status: 'idle',
  turnStartedAt: null,
  lastActivityAt: 0,
  unread: false,
  pinned: false,
  snoozedUntil: null,
  settledAt: null,
  pendingApprovals: 0,
  queued: 0,
  subThreadsRunning: 0,
  limit: null,
  preview: '',
  ...patch
})

const chat = thread('chat', { bot: { role: 'chat', botId: 'moss', isHome: true } })
const look = thread('look', { bot: { role: 'look', botId: 'moss' } })
const worker = thread('worker', { bot: { role: 'worker', botId: 'moss', source: 'chat', requester: null } })

const ids = () => Object.keys(useThreads.getState().threads).sort()

describe('threads store', () => {
  beforeEach(resetThreads)

  it('keeps the threads on bots’ pages when the other list comes, and the other way round', () => {
    setBotThreads([chat, look])
    setThreads([thread('a'), worker])
    expect(ids()).toEqual(['a', 'chat', 'look', 'worker'])
    setThreads([thread('b')])
    expect(ids()).toEqual(['b', 'chat', 'look'])
    setBotThreads([])
    expect(ids()).toEqual(['b'])
  })

  it('takes a new chat from an event and drops it when it is deleted', () => {
    setThreads([thread('a')])
    upsertThread(chat)
    expect(ids()).toEqual(['a', 'chat'])
    removeThread('chat')
    expect(ids()).toEqual(['a'])
  })

  it('leaves the state alone when a thread it never had is deleted', () => {
    setThreads([thread('a')])
    const before = useThreads.getState()
    removeThread('gone')
    expect(useThreads.getState()).toBe(before)
  })
})
