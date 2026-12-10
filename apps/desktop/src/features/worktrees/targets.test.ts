import { describe, expect, it } from 'vitest'
import type { Thread } from '@/features/workspace/types'
import { idleTargets } from './targets'

const thread = (root: string | null, path: string | null, turnStartedAt: number | null) =>
  ({ worktree: { base: 'main', branch: 'b', root, path }, turnStartedAt }) as unknown as Thread

describe('idleTargets', () => {
  it('keeps out a worktree a thread started a turn on', () => {
    const threads = [thread('/w/a', '/w/a/app', 1), thread(null, '/w/b', null), thread('/w/c', null, null)]
    expect(idleTargets(threads, ['/w/a', '/w/b', '/w/c'])).toEqual(['/w/b', '/w/c'])
  })

  it('counts a worktree as running when any thread sharing it is', () => {
    const threads = [thread('/w/a', null, null), thread('/w/a', null, 5)]
    expect(idleTargets(threads, ['/w/a'])).toEqual([])
  })
})
