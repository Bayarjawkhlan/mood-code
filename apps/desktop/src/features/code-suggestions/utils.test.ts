import '@/lib/page-stub'
import { expect, it } from 'vitest'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Thread } from '@/features/workspace/types'
import { offFoldersFor, offProjectIds, offProjectOf, withOffProjects } from './utils'

const project = (id: string, patch: Partial<Project> = {}) => ({ id, path: `/p/${id}`, ...patch }) as Project

const worktree = (projectId: string, path: string) =>
  ({ projectId, worktree: { base: 'main', branch: 'x', path, root: path } }) as unknown as Thread

it('follows the project a file or its worktree belongs to', () => {
  useWorkspace.setState({
    projects: [project('client', { codeSuggestions: false }), project('own')],
    threads: [worktree('client', '/trees/client-x'), worktree('own', '/p/client/trees/own-x')]
  })
  expect(offProjectOf('/p/client/src/a.ts')?.id).toBe('client')
  expect(offProjectOf('/trees/client-x/src/a.ts')?.id).toBe('client')
  expect(offProjectOf('/p/client/trees/own-x/a.ts')).toBeNull()
  expect(offProjectOf('/p/own/a.ts')).toBeNull()
  expect(offProjectOf('/elsewhere/a.ts')).toBeNull()
  expect(offFoldersFor('/elsewhere/a.ts')).toEqual(['/p/client'])
  expect(offFoldersFor('/p/own/a.ts')).toEqual([])
})

it('brings the switches of the projects to another window', () => {
  const projects = [project('a', { codeSuggestions: false }), project('b')]
  expect(offProjectIds(projects)).toEqual(['a'])
  expect(withOffProjects(projects, ['a'])).toBe(projects)
  expect(offProjectIds(withOffProjects(projects, ['b']))).toEqual(['b'])
})
