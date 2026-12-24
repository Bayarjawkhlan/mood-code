import { beforeEach, expect, it } from 'vitest'
import { mainFolderOf, projectRootOf } from './project-root'
import { useWorkspace } from './store'
import type { Project, Thread } from './types'

const WORKTREE = '/data/worktrees/web/fix'

const projects = [
  { id: 'web', path: '/code/web' },
  { id: 'docs', path: '/code/web/docs' }
] as unknown as Array<Project>

const threads = [
  { projectId: 'web' },
  { projectId: 'web', worktree: { path: null } },
  { projectId: 'web', worktree: { path: `${WORKTREE}/` } },
  { projectId: 'docs', worktree: { path: '/code/web/.worktrees/a/docs' } },
  { projectId: 'web', worktree: { path: '/far/away' }, environmentId: 'server' }
] as unknown as Array<Thread>

beforeEach(() => useWorkspace.setState({ projects, threads }))

it.each([
  ['/code/web/src/a.ts', '/code/web'],
  ['/code/web/docs/a.md', '/code/web/docs'],
  ['/code/website/a.ts', null],
  [`${WORKTREE}/src/a.ts`, WORKTREE],
  ['/data/worktrees/web/fix-2/a.ts', null],
  ['/code/web/.worktrees/a/docs/a.md', '/code/web/.worktrees/a/docs'],
  ['/far/away/a.ts', null]
])('puts %s in %s', (path, root) => {
  expect(projectRootOf(path)).toBe(root)
})

it('knows which project a worktree belongs to', () => {
  expect(mainFolderOf(WORKTREE)).toBe('/code/web')
  expect(mainFolderOf('/code/web')).toBeNull()
  expect(mainFolderOf('/elsewhere')).toBeNull()
})
