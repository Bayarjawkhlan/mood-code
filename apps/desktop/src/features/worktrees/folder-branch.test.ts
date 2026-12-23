import { describe, expect, it } from 'vitest'
import type { GitBranch, GitBranches } from '@/lib/ipc'
import { branchOptions, branchToSwitchTo, uncommittedCount } from './folder-branch'

const branch = (name: string, extra: Partial<GitBranch> = {}): GitBranch => ({
  name,
  isRemote: false,
  isCurrent: false,
  upstream: null,
  ahead: 0,
  behind: 0,
  committedAt: 0,
  worktreePath: null,
  ...extra
})

const branches: GitBranches = {
  current: 'feat/bots',
  defaultBranch: 'main',
  branches: [
    branch('feat/bots', { isCurrent: true, worktreePath: '/p' }),
    branch('mood/fix', { worktreePath: '/w/fix' }),
    branch('origin/main', { isRemote: true }),
    branch('main')
  ]
}

describe('branchOptions', () => {
  it('puts the default branch first and marks branches another worktree has', () => {
    expect(branchOptions(branches)).toEqual([
      { name: 'main', isElsewhere: false },
      { name: 'feat/bots', isElsewhere: false },
      { name: 'mood/fix', isElsewhere: true }
    ])
  })
})

describe('branchToSwitchTo', () => {
  it('switches only for a branch the folder is not on', () => {
    expect(branchToSwitchTo({ kind: 'checkout', branch: 'main' }, branches)).toBe('main')
    expect(branchToSwitchTo({ kind: 'checkout', branch: 'feat/bots' }, branches)).toBeNull()
    expect(branchToSwitchTo({ kind: 'checkout' }, branches)).toBeNull()
    expect(branchToSwitchTo({ kind: 'worktree', base: 'main' }, branches)).toBeNull()
  })
})

describe('uncommittedCount', () => {
  it('leaves out untracked files', () => {
    const files = [
      { path: 'a.ts', code: ' M' },
      { path: 'b.ts', code: 'A ' },
      { path: 'notes.md', code: '??' }
    ]
    expect(uncommittedCount({ isRepo: true, problem: null, branch: 'main', files })).toBe(2)
  })
})
