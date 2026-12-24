import { describe, expect, it } from 'vitest'
import type { ActiveLocation, Project, Thread } from '@/features/workspace/types'
import { compactPath, locationMode, projectWorktrees, showsThreadGit } from './utils'

const project = { id: 'p1', name: 'cors', path: '/Users/me/code/cors' } as unknown as Project

const thread = (id: string, fields: Partial<Thread>) =>
  ({
    id,
    projectId: 'p1',
    archivedAt: null,
    updatedAt: 0,
    title: id,
    ...fields
  }) as unknown as Thread

const worktree = (path: string | null, branch: string) => ({ base: 'main', branch, path, root: path })

describe('projectWorktrees', () => {
  it('lists that of the active thread, those of other threads, then those of bot workers', () => {
    const threads = [
      thread('bot', {
        worktree: worktree('/w/bot', 'mood/fix-ci'),
        bot: { botId: 'moss', role: 'worker', source: 'chat', requester: null },
        updatedAt: 9
      }),
      thread('older', { worktree: worktree('/w/older', 'mood/older'), updatedAt: 1 }),
      thread('newer', { worktree: worktree('/w/newer', 'mood/newer'), updatedAt: 5 }),
      thread('active', { worktree: worktree('/w/active', 'mood/active'), updatedAt: 0 }),
      thread('folder', { updatedAt: 7 }),
      thread('unmade', { worktree: worktree(null, 'mood/unmade') }),
      thread('archived', { worktree: worktree('/w/archived', 'mood/archived'), archivedAt: 3 }),
      thread('unused', {
        worktree: { ...worktree('/w/unused', 'mood/unused'), start: 'c', unused: true },
        updatedAt: 8
      }),
      thread('elsewhere', { projectId: 'p2' as Thread['projectId'], worktree: worktree('/w/else', 'mood/else') })
    ]
    const keys = projectWorktrees(project, threads, 'active').map(({ key }) => key)
    expect(keys).toEqual(['/w/active', '/w/newer', '/w/older', '/w/bot'])
  })

  it('lists a worktree two threads share once', () => {
    const threads = [
      thread('a', { worktree: worktree('/w/same', 'mood/same') }),
      thread('b', { worktree: worktree('/w/same', 'mood/same') })
    ]
    expect(projectWorktrees(project, threads, null)).toHaveLength(1)
  })
})

describe('locationMode', () => {
  const folder = { key: 'p1', root: '/Users/me/code/cors', name: 'cors', project } as ActiveLocation
  const tree = { ...folder, key: '/w/a', root: '/w/a', branch: 'mood/a' }

  it('says whether the sidebar follows a worktree, the project folder, or is pinned', () => {
    expect(locationMode(tree, false)).toBe('worktree')
    expect(locationMode(folder, false)).toBe('projectFolder')
    expect(locationMode(tree, true)).toBe('pinned')
  })
})

describe('showsThreadGit', () => {
  const view = { isOpen: true, tab: 'git' as const, isPinned: false, activeKey: '/w/a' }

  it('is pressed only while the open sidebar follows this thread on Git', () => {
    expect(showsThreadGit(view, '/w/a')).toBe(true)
    expect(showsThreadGit(view, '/w/b')).toBe(false)
    expect(showsThreadGit({ ...view, isOpen: false }, '/w/a')).toBe(false)
    expect(showsThreadGit({ ...view, tab: 'files' }, '/w/a')).toBe(false)
    expect(showsThreadGit({ ...view, isPinned: true }, '/w/a')).toBe(false)
    expect(showsThreadGit(view, null)).toBe(false)
  })
})

describe('compactPath', () => {
  it('shows the home folder as ~ and only the last folders of a deep path', () => {
    expect(compactPath('/Users/me/Library/App/worktrees/cors/preflight-limit', '/Users/me')).toBe(
      '~/…/worktrees/cors/preflight-limit'
    )
    expect(compactPath('/Users/me/code/cors', '/Users/me/')).toBe('~/code/cors')
    expect(compactPath('/opt/a/b/c/d/e', null)).toBe('/…/c/d/e')
    expect(compactPath('/opt/a', '')).toBe('/opt/a')
  })
})
