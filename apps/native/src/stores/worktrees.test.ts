import type { WorktreeView } from '@mood-code/protocol'
import { beforeEach, describe, expect, it } from 'vitest'

import { resetWorktrees, setWorktrees, useWorktrees, worktreeKey } from './worktrees'

const worktree = (id: string, size: number | null): WorktreeView => ({
  id,
  projectId: 'p',
  branch: id,
  base: 'main',
  folder: `/w/${id}`,
  missing: false,
  merged: false,
  uncommitted: 0,
  unpushed: 0,
  ignored: { count: 0, complete: true },
  size,
  threads: [],
  kept: false,
  state: [],
  blocked: null,
  mergeThreadId: null
})

describe('setWorktrees', () => {
  beforeEach(resetWorktrees)

  it('keeps the sizes it knew when a quick list comes without them', () => {
    setWorktrees('p', [worktree('a', 100), worktree('b', 200)], [])
    setWorktrees('p', [worktree('a', null), worktree('c', null)], [])
    const { sizes, lists } = useWorktrees.getState()
    expect(sizes[worktreeKey({ projectId: 'p', id: 'a' })]).toBe(100)
    expect(sizes[worktreeKey({ projectId: 'p', id: 'c' })]).toBeUndefined()
    expect(lists.p?.hasSizes).toBe(false)
  })
})
