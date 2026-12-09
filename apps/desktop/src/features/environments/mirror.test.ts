import { describe, expect, it } from 'vitest'
import type { ChatItem, Project, Thread } from '@/features/workspace/types'
import {
  applyItemChange,
  folderMirrorKey,
  isShadowTurnOver,
  mergeHead,
  parseRemoteKey,
  parseRemotePath,
  remoteKey,
  remoteRoot,
  shadowItems,
  toLocalProject,
  toLocalThread
} from './mirror'

const item = (id: string, text = id) => ({ id, kind: 'assistant', text }) as unknown as ChatItem

describe('remote keys', () => {
  it('round-trip and refuse ids without both halves', () => {
    expect(parseRemoteKey(remoteKey('env', 'thread-1'))).toEqual({ environmentId: 'env', id: 'thread-1' })
    expect(parseRemoteKey('local-id')).toBeNull()
    expect(parseRemoteKey('~x')).toBeNull()
    expect(parseRemoteKey('env~')).toBeNull()
  })
})

describe('folder mirror keys', () => {
  it('are stable per folder, differ between folders and are safe as a folder name', async () => {
    const key = await folderMirrorKey('/Users/me/code/app')
    expect(await folderMirrorKey('/Users/me/code/app')).toBe(key)
    expect(await folderMirrorKey('/Users/me/code/other')).not.toBe(key)
    expect(key).toMatch(/^folder-[0-9a-f]{24}$/)
  })
})

describe('remote paths', () => {
  it('name a project folder, a file under it, or the home folder', () => {
    expect(parseRemotePath(`${remoteRoot('env', 'p1')}/src/main.rs`)).toEqual({
      environmentId: 'env',
      projectId: 'p1',
      relative: 'src/main.rs'
    })
    expect(parseRemotePath(remoteRoot('env', 'p1'))).toEqual({ environmentId: 'env', projectId: 'p1', relative: '' })
    expect(parseRemotePath(remoteRoot('env', null))).toEqual({ environmentId: 'env', projectId: null, relative: '' })
    expect(parseRemotePath('/Users/me/moodenv://x')).toBeNull()
    expect(parseRemotePath('moodenv://')).toBeNull()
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

    const project = toLocalProject('env', {
      id: 'p1',
      path: '/Users/me/app',
      image: 'x.png',
      scripts: [{}]
    } as unknown as Project)
    expect(project).toMatchObject({
      id: 'env~p1',
      path: 'moodenv://env/p1',
      remotePath: '/Users/me/app',
      image: null,
      scripts: [],
      environmentId: 'env'
    })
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

describe('shadow threads', () => {
  it('copy only this turn, without the prompt, under prefixed ids', () => {
    const user = { id: 'u2', kind: 'user', text: 'go', images: [], messageId: null, fileSnapshot: { kind: 'none' } }
    const sub = { id: 's1', kind: 'subThread', subThreadId: 'sub-1' } as ChatItem
    const items = [item('a1'), user as ChatItem, item('a2'), sub]
    expect(shadowItems('env', items, new Set(['a1']))).toEqual([
      item('env~a2', 'a2'),
      { id: 'env~s1', kind: 'subThread', subThreadId: 'env~sub-1' }
    ])
  })

  it('end their turn when the end time changes, whatever the clocks say', () => {
    expect(isShadowTurnOver({ turnStartedAt: 5, lastTurnEndedAt: 1 }, 1)).toBe(false)
    expect(isShadowTurnOver({ turnStartedAt: null, lastTurnEndedAt: 1 }, 1)).toBe(false)
    expect(isShadowTurnOver({ turnStartedAt: null, lastTurnEndedAt: 0 }, 1)).toBe(true)
    expect(isShadowTurnOver({ turnStartedAt: null, lastTurnEndedAt: 7 }, null)).toBe(true)
  })
})
