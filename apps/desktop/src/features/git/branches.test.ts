import { describe, expect, it } from 'vitest'
import type { GitBranch } from '@/lib/ipc'
import { branchPlace } from './branches'

const branch = (fields: Partial<GitBranch>): GitBranch => ({
  name: 'feat/x',
  isRemote: false,
  isCurrent: false,
  upstream: null,
  ahead: 0,
  behind: 0,
  committedAt: 0,
  worktreePath: null,
  ...fields
})

describe('branchPlace', () => {
  const folder = '/code/repo/app'

  it('says where a local branch is checked out', () => {
    expect(branchPlace(branch({ isCurrent: true, worktreePath: '/w/x' }), folder)).toBe('here')
    expect(branchPlace(branch({ worktreePath: '/code/repo' }), folder)).toBe('projectFolder')
    expect(branchPlace(branch({ worktreePath: '/w/other' }), folder)).toBe('otherWorktree')
    expect(branchPlace(branch({}), folder)).toBeNull()
  })

  it('treats remote branches as free and an unknown project folder as another worktree', () => {
    expect(branchPlace(branch({ isRemote: true, worktreePath: '/w/x' }), folder)).toBeNull()
    expect(branchPlace(branch({ worktreePath: '/code/repo' }), null)).toBe('otherWorktree')
  })
})
