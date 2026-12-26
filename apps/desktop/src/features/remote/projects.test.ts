import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommandType, Outcome, ProjectChange, ResultFor } from '@mood-code/protocol'
import { PROJECT_COLORS as SENT_COLORS, PROJECT_ICONS as SENT_ICONS } from '@mood-code/protocol'
import '@/lib/test-page'
import { useProviders } from '@/features/models/store'
import { PROJECT_COLORS, PROJECT_ICONS } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectId } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import type { ProviderInstance } from '@/lib/ipc'
import { toProjectView } from './project-views'
import { handleProjectCommand } from './projects'

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    remoteProjectChoices: (path: string) => ({
      status: 'ok',
      result: {
        type: 'listFolders',
        home: '/Users/me',
        path,
        folders: [{ name: 'app', git: true }, { name: 'notes' }],
        truncated: false
      }
    }),
    remoteProjectFolder: (path: string) => {
      if (path.startsWith('.')) throw new Error('That path is outside the project.')
      return `/Users/me/${path}`
    }
  }
  const ipc = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        async (...args: Array<never>) =>
          (await known[name]?.(...args)) ?? null
    }
  )
  return { ...actual, ipc }
})

const aProject = (patch: Partial<Project> = {}): Project => ({
  id: 'p1' as ProjectId,
  name: 'App',
  path: '/Users/me/work/app',
  image: null,
  imageCheckedAt: null,
  pinned: false,
  lastUsedAt: null,
  color: 'teal',
  ...patch
})

const okOf = <T extends CommandType>(outcome: Outcome, type: T): ResultFor<T> => {
  if (outcome.status !== 'ok' || outcome.result.type !== type) throw new Error(JSON.stringify(outcome))
  return outcome.result as ResultFor<T>
}

const codeOf = (outcome: Outcome) => (outcome.status === 'error' ? outcome.error.code : 'ok')

const change = (next: ProjectChange, projectId = 'p1') =>
  handleProjectCommand({ type: 'changeProject', projectId, change: next })

const now = (id = 'p1') => useWorkspace.getState().projects.find((project) => project.id === id)

beforeEach(() => {
  useProviders.setState({
    instances: [{ id: 'claude', kind: 'claude', displayName: 'Claude', enabled: true } as ProviderInstance]
  })
  useWorkspace.setState({ projects: [aProject()], threads: [] })
})

describe('a project on the phone', () => {
  it('has the colours and icons of the desktop', () => {
    expect(PROJECT_COLORS.map(({ id }) => id)).toEqual(SENT_COLORS)
    expect(PROJECT_ICONS.map(({ id }) => id)).toEqual(SENT_ICONS)
  })

  it('has a picture only while no icon is chosen, and another id when it changes', () => {
    const image = '/data/project-icons/p1.png'
    const first = toProjectView(aProject({ image, imageCheckedAt: 1 })).pictureId
    expect(first).toBeDefined()
    expect(toProjectView(aProject({ image, imageCheckedAt: 2 })).pictureId).not.toBe(first)
    expect(toProjectView(aProject({ image, icon: 'rocket' }))).toMatchObject({ icon: 'rocket' })
    expect(toProjectView(aProject({ image, icon: 'rocket' })).pictureId).toBeUndefined()
  })

  it.each<[ProjectChange, Partial<Project>]>([
    [{ type: 'name', name: '  Mood ' }, { name: 'Mood' }],
    [{ type: 'shortName', shortName: 'm-c 12' }, { initials: 'mc1' }],
    [{ type: 'shortName', shortName: null }, { initials: null }],
    [{ type: 'color', color: 'pink' }, { color: 'pink' }],
    [{ type: 'icon', icon: 'book' }, { icon: 'book' }],
    [
      { type: 'icon', icon: null },
      { icon: null, image: null }
    ],
    [{ type: 'pinned', pinned: true }, { pinned: true }],
    [{ type: 'archived', archived: true }, { archived: true }],
    [{ type: 'worktreeDefault', on: false }, { worktreeByDefault: false }]
  ])('takes %j', async (next, patch) => {
    okOf(await change(next), 'changeProject')
    expect(now()).toMatchObject(patch)
  })

  it('refuses what the desktop would not offer', async () => {
    expect(codeOf(await change({ type: 'name', name: ' ' }))).toBe('badRequest')
    expect(codeOf(await change({ type: 'name', name: 'x'.repeat(101) }))).toBe('badRequest')
    expect(codeOf(await change({ type: 'color', color: 'url(x)' }))).toBe('badRequest')
    expect(codeOf(await change({ type: 'icon', icon: 'nope' }))).toBe('badRequest')
    expect(codeOf(await change({ type: 'model', model: { providerId: 'x', model: null, effort: null } }))).not.toBe(
      'ok'
    )
    expect(now()).toEqual(aProject())
  })

  it('keeps the access when the model changes, and follows the last pick again', async () => {
    await change({ type: 'access', access: 'full' })
    const { project } = okOf(
      await change({ type: 'model', model: { providerId: 'claude', model: null, effort: null } }),
      'changeProject'
    )
    expect(project).toMatchObject({ access: 'full', model: { providerId: 'claude' } })
    const again = okOf(await change({ type: 'followLast' }), 'changeProject')
    expect(again.project.model).toBeNull()
  })

  it('of another computer can only be hidden here', async () => {
    useWorkspace.setState({ projects: [aProject({ id: 'e~p' as ProjectId, environmentId: 'e' })] })
    expect(codeOf(await change({ type: 'name', name: 'Mine' }, 'e~p'))).toBe('invalidState')
    expect(codeOf(await handleProjectCommand({ type: 'previewProjectRemoval', projectId: 'e~p' }))).toBe('invalidState')
    await change({ type: 'hidden', hidden: true }, 'e~p').catch(() => undefined)
    expect(now('e~p')?.hiddenAt).toBeDefined()
  })
})

describe('adding and removing a project', () => {
  it('names the folders that are projects already', async () => {
    const { folders } = okOf(await handleProjectCommand({ type: 'listFolders', path: 'work' }), 'listFolders')
    expect(folders).toEqual([{ name: 'app', git: true, projectId: 'p1' }, { name: 'notes' }])
  })

  it('adds a folder once', async () => {
    const added = okOf(await handleProjectCommand({ type: 'addProject', path: 'work/notes' }), 'addProject')
    expect(added).toMatchObject({ isNew: true, project: { path: '/Users/me/work/notes', name: 'notes' } })
    const again = okOf(await handleProjectCommand({ type: 'addProject', path: 'work/notes' }), 'addProject')
    expect(again).toMatchObject({ isNew: false, project: { id: added.project.id } })
  })

  it('refuses a folder the desktop refuses and a path that is too long', async () => {
    expect(codeOf(await handleProjectCommand({ type: 'addProject', path: '.ssh' }))).toBe('badRequest')
    expect(codeOf(await handleProjectCommand({ type: 'listFolders', path: 'x'.repeat(2_000) }))).toBe('badRequest')
    expect(codeOf(await handleProjectCommand({ type: 'listFolders', path: '', environmentId: 'gone' }))).toBe(
      'notFound'
    )
  })

  it('asks again when threads came in after the question', async () => {
    const { look } = okOf(
      await handleProjectCommand({ type: 'previewProjectRemoval', projectId: 'p1' }),
      'previewProjectRemoval'
    )
    expect(look).toMatchObject({ threads: 0, running: 0 })
    useWorkspace.getState().createThread('p1' as ProjectId, 'claude', null)
    const refused = okOf(
      await handleProjectCommand({ type: 'removeProject', projectId: 'p1', lookId: look.id }),
      'removeProject'
    )
    expect(refused).toMatchObject({ done: false, look: { threads: 1 } })
    expect(now()).toBeDefined()
    const done = okOf(
      await handleProjectCommand({ type: 'removeProject', projectId: 'p1', lookId: refused.look?.id ?? '' }),
      'removeProject'
    )
    expect(done).toEqual({ type: 'removeProject', done: true, look: null })
    expect(now()).toBeUndefined()
  })
})
