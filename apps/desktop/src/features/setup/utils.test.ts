import '@/lib/page-stub'
import { beforeEach, expect, it, vi } from 'vitest'
import { useNewThread } from '@/features/new-thread/store'
import { usePlugins } from '@/features/plugins/store'
import { useSettings } from '@/features/settings/store'
import { useTerminals } from '@/features/terminal/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import { openSetup } from './open'
import { setupSnapshot, useSetup } from './store'
import { closeSetup, finishSetup, installLanguages, lookForLanguages, showStep, stepIndex, tickLanguage } from './utils'

const backend = vi.hoisted(() => ({ installs: [] as Array<string>, isFailing: false }))

const tools = (id: string) => [
  { id: `${id}-server`, name: id, roles: ['languageServer'], kind: 'download', size: 10, version: null, needs: null }
]

vi.mock('@/lib/ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    homeDir: () => '/home',
    pluginsCatalog: () =>
      ['rust', 'go', 'python'].map((id) => ({ id, name: id, category: 'language', extensions: [], tools: tools(id) })),
    pluginsStatus: (ids: Array<string>) =>
      ids.map((id) => ({ id, needs: [], tools: [{ id: `${id}-server`, version: null, found: { type: 'missing' } }] })),
    pluginsFolderLanguages: () => {
      if (backend.isFailing) throw new Error('Gone')
      return {
        languages: [
          { plugin: 'go', files: 3 },
          { plugin: 'rust', files: 1 }
        ],
        readable: true,
        complete: true
      }
    },
    pluginToolInstall: (id: string) => {
      backend.installs.push(id)
      if (id === 'go') throw new Error('No connection')
      return { id: `${id}-server`, version: '1', found: { type: 'managed', path: '/x', version: '1', outdated: false } }
    }
  }
  const answer = (name: string, args: Array<never>) => new Promise((resolve) => resolve(known[name]?.(...args) ?? null))
  const ipc = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        (...args: Array<never>) =>
          answer(name, args)
    }
  )
  return { ...actual, ipc }
})

const project = { id: 'p', name: 'harbor', path: '/code/harbor' } as Project
const start = useSetup.getState()

beforeEach(() => {
  backend.installs = []
  backend.isFailing = false
  useSetup.setState({ ...start, isDone: false, projectId: project.id })
  useWorkspace.setState({ projects: [project], activeProjectKey: null })
  usePlugins.setState({ downloads: {}, statuses: {}, installed: {} })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

it('ticks what the folder has once, and never over a choice made by hand', async () => {
  await lookForLanguages(project)
  expect(useSetup.getState().languages).toEqual(['go', 'rust'])
  tickLanguage('go', false)
  useSetup.setState({ scan: null })
  await lookForLanguages(project)
  expect(useSetup.getState().languages).toEqual(['rust'])
})

it('ticks nothing in a folder it could not read', async () => {
  backend.isFailing = true
  await lookForLanguages(project)
  expect(useSetup.getState().scan?.found?.readable).toBe(false)
  expect(useSetup.getState().languages).toEqual([])
})

it('drops what it read of a folder that is no longer the chosen one', async () => {
  const reading = lookForLanguages(project)
  useSetup.setState({ projectId: null })
  await reading
  expect([useSetup.getState().scan, useSetup.getState().languages]).toEqual([null, null])
})

it('installs one language after the other, and goes on after one that failed', async () => {
  await lookForLanguages(project)
  const first = installLanguages(['go', 'rust'])
  expect(useSetup.getState().languages).toEqual([])
  void installLanguages(['python'])
  await first
  expect(backend.installs).toEqual(['rust', 'go', 'python'])
  expect(useSetup.getState().installing).toEqual([])
  expect(usePlugins.getState().downloads['go/go-server']).toMatchObject({ status: 'failed' })
})

it('changes nothing by a step back or forward', () => {
  tickLanguage('rust', true)
  const settings = useSettings.getState()
  showStep(2)
  showStep(1)
  showStep(9)
  expect(setupSnapshot()).toEqual({ isDone: false, step: 'agents', projectId: 'p', languages: ['rust'] })
  expect(stepIndex('agents')).toBe(1)
  expect(useSettings.getState()).toBe(settings)
})

it('opens again at the first screen and stays done, so the next start does not show it', () => {
  const navigate = vi.fn()
  useSetup.setState({ isDone: true, step: 'extras', languages: ['rust'] })
  openSetup(navigate)
  expect(setupSnapshot()).toEqual({ isDone: true, step: 'look', projectId: null, languages: null })
  expect(navigate).toHaveBeenCalledOnce()
  closeSetup(navigate)
  expect(navigate).toHaveBeenLastCalledWith({ href: '/', replace: true })
})

it('ends in a new thread of the project with the terminals it started, or in the Inbox', () => {
  const navigate = vi.fn()
  const tab = { id: 't', cwdKey: null } as ReturnType<typeof useTerminals.getState>['tabs'][number]
  useTerminals.setState({
    tabs: [
      { ...tab, paneIds: [] },
      { ...tab, id: 'other', paneIds: [] }
    ]
  })
  useSetup.setState({ terminalIds: ['t'] })
  finishSetup(navigate)
  expect(navigate).toHaveBeenLastCalledWith({ to: '/threads', replace: true })
  expect([useWorkspace.getState().activeProjectKey, useNewThread.getState().isOpen]).toEqual(['p', true])
  expect(useTerminals.getState().tabs.map(({ id, cwdKey }) => [id, cwdKey])).toEqual([
    ['t', 'p'],
    ['other', null]
  ])
  expect(useSetup.getState().isDone).toBe(true)

  useSetup.setState({ isDone: false })
  useWorkspace.setState({ projects: [{ ...project, archived: true }] })
  finishSetup(navigate)
  expect(navigate).toHaveBeenLastCalledWith({ to: '/inbox', replace: true })
  expect(useSetup.getState().isDone).toBe(true)
})
