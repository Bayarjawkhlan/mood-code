import type { InboxView, ThreadSummary } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { badgeText, inboxItems } from './utils'

const thread = (id: string): ThreadSummary => ({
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
  preview: ''
})

const inbox = (patch: Partial<InboxView> = {}): InboxView => ({
  needsYou: [],
  working: [],
  unread: [],
  count: 0,
  ...patch
})

describe('inboxItems', () => {
  it('keeps the desktop order of groups and rows, each group under its heading', () => {
    const threads = { a: thread('a'), b: thread('b'), c: thread('c') }
    const view = inbox({
      needsYou: [{ threadId: 'b', reason: 'approval' }],
      working: [],
      unread: [
        { threadId: 'c', reason: 'done' },
        { threadId: 'a', reason: 'done' }
      ]
    })
    expect(inboxItems(view, threads).map((item) => (item.type === 'section' ? item.section : item.thread.id))).toEqual([
      'needsYou',
      'b',
      'unread',
      'c',
      'a'
    ])
  })

  it('leaves out entries whose thread the phone does not have, and a group left empty by that', () => {
    const view = inbox({
      working: [{ threadId: 'gone', reason: 'running' }],
      unread: [{ threadId: 'a', reason: 'done' }]
    })
    const items = inboxItems(view, { a: thread('a') })
    expect(items).toEqual([
      { type: 'section', section: 'unread', count: 1 },
      { type: 'row', section: 'unread', reason: 'done', thread: thread('a') }
    ])
  })
})

describe('badgeText', () => {
  it('shows no badge at 0 and caps long counts', () => {
    expect(badgeText(0)).toBeNull()
    expect(badgeText(7)).toBe('7')
    expect(badgeText(120)).toBe('99+')
  })
})
