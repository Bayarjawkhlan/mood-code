import { describe, expect, it } from 'vitest'
import { threadMenuEntries } from './menu'
import type { ThreadMenuContext } from './menu'

const everything: ThreadMenuContext = {
  hasLocation: true,
  hasProject: true,
  canFork: true,
  hasJobEntry: false,
  isRepo: true,
  isGithubOn: true,
  hasSummary: true,
  isWorktree: true,
  canCloseSplit: true
}

describe('threadMenuEntries', () => {
  it('keeps the fixed order for a worktree thread in a split', () => {
    expect(threadMenuEntries(everything)).toEqual([
      'location',
      'projectSettings',
      'fork',
      'separator',
      'branch',
      'commitPush',
      'commit',
      'push',
      'pullRequests',
      'changes',
      'separator',
      'worktree',
      'closeSplit'
    ])
  })

  it('offers a pull request from the git group when the thread has no worktree', () => {
    const entries = threadMenuEntries({ ...everything, isWorktree: false, canCloseSplit: false })
    expect(entries).toEqual([
      'location',
      'projectSettings',
      'fork',
      'separator',
      'branch',
      'commitPush',
      'commit',
      'push',
      'pullRequests',
      'createPullRequest',
      'changes'
    ])
  })

  it('leaves out git actions outside a repository and never starts or ends on a separator', () => {
    const entries = threadMenuEntries({ ...everything, isRepo: false, isWorktree: false })
    expect(entries).toEqual(['location', 'projectSettings', 'fork', 'separator', 'closeSplit'])
  })

  it('has no doubled separators when only the split can be closed', () => {
    const entries = threadMenuEntries({
      ...everything,
      hasLocation: false,
      canFork: false,
      isRepo: false,
      isWorktree: false
    })
    expect(entries).toEqual(['closeSplit'])
  })

  it('hides pull requests when GitHub is off', () => {
    const entries = threadMenuEntries({ ...everything, isGithubOn: false, isWorktree: false })
    expect(entries).not.toContain('pullRequests')
    expect(entries).not.toContain('createPullRequest')
  })
})
