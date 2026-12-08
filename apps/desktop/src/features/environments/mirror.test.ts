import { describe, expect, it } from 'vitest'
import type { ChatItem, Project, Thread } from '@/features/workspace/types'
import { applyItemChange, mergeHead, parseRemoteKey, remoteKey, toLocalProject, toLocalThread } from './mirror'

const item = (id: string, text = id) => ({ id, kind: 'assistant', text }) as unknown as ChatItem

describe('remote keys', () => {
  it('round-trip and refuse ids without both halves', () => {
    expect(parseRemoteKey(remoteKey('env', 'thread-1'))).toEqual({ environmentId: 'env', id: 'thread-1' })
    expect(parseRemoteKey('local-id')).toBeNull()
    expect(parseRemoteKey('~x')).toBeNull()
    expect(parseRemoteKey('env~')).toBeNull()
  })
})

describe('applyItemChange', () => {
  it('replaces in place, appends new items and drops removed ones', () => {
    const current = [item('a'), item('b'), item('c')]
    const next = applyItemChange(current, [item('b', 'new'), item('d')], ['c'])
    expect(next.map((entry) => entry.id)).toEqual(['a', 'b', 'd'])
    expect(next[1]).toEqual(item('b', 'new'))
    expect(current).toHaveLength(3)
  })
})

describe('mirroring', () => {
  it('prefixes ids and drops what points at the other computer’s disk', () => {
    const remote = {
      id: 't1',
      projectId: 'p1',
      scratchPath: '/tmp/x',
      cwd: '/remote/path',
      schedule: { role: 'run', scheduleId: 's' },
      items: [],
      subThreads: []
    } as unknown as Thread
    const local = toLocalThread('env', remote)
    expect(local).toMatchObject({ id: 'env~t1', projectId: 'env~p1', scratchPath: null, environmentId: 'env' })
    expect('cwd' in local).toBe(false)
    expect('schedule' in local).toBe(false)

    const project = toLocalProject('env', { id: 'p1', image: 'x.png', scripts: [{}] } as unknown as Project)
    expect(project).toMatchObject({ id: 'env~p1', image: null, scripts: [], environmentId: 'env' })
  })

  it('keeps loaded transcripts when only the head changes', () => {
    const existing = {
      id: 't',
      items: [item('a')],
      subThreads: [{ id: 's', items: [item('b')] }]
    } as unknown as Thread
    const head = { id: 't', title: 'New', items: [], subThreads: [{ id: 's', items: [] }] } as unknown as Thread
    const merged = mergeHead(head, existing)
    expect(merged.items).toEqual([item('a')])
    expect(merged.subThreads[0]?.items).toEqual([item('b')])
    expect(mergeHead(head, undefined).items).toEqual([])
  })
})
