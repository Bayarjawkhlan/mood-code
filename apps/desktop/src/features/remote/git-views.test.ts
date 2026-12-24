import { describe, expect, it } from 'vitest'
import type { GitBranches, GitStatus } from '@/lib/ipc'
import { toGitBranchViews, toGitStatusView } from './git-views'

const status: GitStatus = {
  isRepo: true,
  problem: null,
  branch: 'feat/login',
  files: [
    { path: 'src/app.ts', code: ' M' },
    { path: 'logo.png', code: 'A ' },
    { path: 'notes.txt', code: '??' },
    { path: 'old.ts', code: 'D ' },
    { path: 'merge.ts', code: 'UU' },
    { path: 'moved.ts', code: 'R ' }
  ]
}

const branches: GitBranches = {
  current: 'feat/login',
  defaultBranch: 'main',
  branches: [
    {
      name: 'origin/main',
      isRemote: true,
      isCurrent: false,
      upstream: null,
      ahead: 0,
      behind: 0,
      committedAt: 300,
      worktreePath: null
    },
    {
      name: 'main',
      isRemote: false,
      isCurrent: false,
      upstream: 'origin/main',
      ahead: 0,
      behind: 0,
      committedAt: 100,
      worktreePath: null
    },
    {
      name: 'feat/login',
      isRemote: false,
      isCurrent: true,
      upstream: 'origin/feat/login',
      ahead: 2,
      behind: 1,
      committedAt: 200,
      worktreePath: null
    }
  ]
}

describe('toGitStatusView', () => {
  it('reads the change, the staged side and the line counts of each file', () => {
    const view = toGitStatusView(
      status,
      branches,
      { files: [{ path: 'src/app.ts', added: 12, removed: 3 }], remote: 'origin' },
      false
    )
    expect(view.files.map((file) => [file.path, file.change, file.staged])).toEqual([
      ['src/app.ts', 'modified', false],
      ['logo.png', 'added', true],
      ['notes.txt', 'untracked', false],
      ['old.ts', 'deleted', true],
      ['merge.ts', 'conflicted', true],
      ['moved.ts', 'renamed', true]
    ])
    expect(view.files[0]).toMatchObject({ added: 12, removed: 3 })
    expect(view.files[1]).toMatchObject({ added: null, removed: null })
    expect(view).toMatchObject({
      branch: 'feat/login',
      upstream: 'origin/feat/login',
      remote: 'origin',
      defaultBranch: 'main',
      ahead: 2,
      behind: 1,
      omitted: 0
    })
  })

  it('caps the file list and counts what it left out', () => {
    const many: GitStatus = {
      isRepo: true,
      problem: null,
      branch: 'main',
      files: Array.from({ length: 502 }, (_, at) => ({ path: `f${at}`, code: '??' }))
    }
    const view = toGitStatusView(many, null, null, true)
    expect(view.files).toHaveLength(500)
    expect(view.omitted).toBe(2)
    expect(view.worktree).toBe(true)
  })
})

describe('toGitBranchViews', () => {
  it('lists local branches first, newest first, with times in milliseconds', () => {
    expect(toGitBranchViews(branches).map((branch) => [branch.name, branch.committedAt])).toEqual([
      ['feat/login', 200_000],
      ['main', 100_000],
      ['origin/main', 300_000]
    ])
  })
})
