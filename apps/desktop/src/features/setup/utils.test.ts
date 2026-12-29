import '@/lib/page-stub'
import { beforeEach, expect, it, vi } from 'vitest'
import { useNewThread } from '@/features/new-thread/store'
import { usePlugins } from '@/features/plugins/store'
import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { useTerminals } from '@/features/terminal/store'
import { useTour } from '@/features/tour/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Thread } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import { openSetup } from './open'
import { hydrateSetup, setupSnapshot, useSetup } from './store'
import {
  chooseProject,
  closeSetup,
  continueInstalls,
  finishSetup,
  installLanguages,
  isSetupNext,
  leaveSetup,
  lookForLanguages,
  runInSetup,
  showStep,
  stepIndex,
  tickLanguage
} from './utils'

const backend = vi.hoisted(() => ({ installs: [] as Array<string>, looks: 0, isFailing: false, isHanging: false }))

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: () => Promise.resolve('/code/harbor') }))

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
      backend.looks += 1
      if (backend.isFailing) throw new Error('Gone')
      if (backend.isHanging) return new Promise(() => undefined)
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
  backend.looks = 0
  backend.isFailing = false
  backend.isHanging = false
  useSetup.setState({ ...start, isDone: false, projectId: project.id })
  useWorkspace.setState({ projects: [project], threads: [], activeProjectKey: null })
  usePlugins.setState({ downloads: {}, statuses: {}, installed: {} })
  useTerminals.setState({ tabs: [] })
  useLayout.setState({ terminalOpen: false })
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
  expect(useSetup.getState().scan?.found.readable).toBe(false)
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
  expect(setupSnapshot()).toMatchObject({ isDone: false, step: 'agents', projectId: 'p', languages: ['rust'] })
  expect(stepIndex('agents')).toBe(1)
  expect(useSettings.getState()).toBe(settings)
})

it('opens again at the first screen and stays done, so the next start does not show it', () => {
  const navigate = vi.fn()
  useSetup.setState({ isDone: true, step: 'extras', languages: ['rust'] })
  openSetup(navigate)
  expect(setupSnapshot()).toMatchObject({ isDone: true, step: 'look', projectId: null, languages: null })
  expect(navigate).toHaveBeenCalledOnce()
  closeSetup(navigate)
  expect(navigate).toHaveBeenLastCalledWith({ href: '/', replace: true })
})

const tab = (id: string) =>
  ({ id, cwdKey: null, commandTitle: id, paneIds: [] }) as unknown as ReturnType<
    typeof useTerminals.getState
  >['tabs'][number]

const openTab = (id: string) => {
  useTerminals.setState(({ tabs }) => ({ tabs: [...tabs, tab(id)] }))
  useLayout.getState().setTerminalOpen(true)
  return id
}

const places = () => useTerminals.getState().tabs.map(({ id, cwdKey }) => [id, cwdKey])

it('ends in a new thread of the project, or in the Inbox', () => {
  const navigate = vi.fn()
  finishSetup(navigate)
  expect(navigate).toHaveBeenLastCalledWith({ to: '/threads', replace: true })
  expect([useWorkspace.getState().activeProjectKey, useNewThread.getState().isOpen]).toEqual(['p', true])
  expect(useSetup.getState().isDone).toBe(true)

  useSetup.setState({ isDone: false })
  useWorkspace.setState({ projects: [{ ...project, archived: true }] })
  finishSetup(navigate)
  expect(navigate).toHaveBeenLastCalledWith({ to: '/inbox', replace: true })
  expect(useSetup.getState().isDone).toBe(true)
})

it('opens the new thread only after the tour', () => {
  useNewThread.setState({ isOpen: false })
  finishSetup(vi.fn(), true)
  expect([useTour.getState().isOpen, useNewThread.getState().isOpen]).toEqual([true, false])
  useTour.getState().finish()
  expect([useTour.getState().isOpen, useNewThread.getState().isOpen]).toEqual([false, true])
})

it('takes only its own terminals along, and puts the panel back', () => {
  for (const wasOpen of [true, false]) {
    useTerminals.setState({ tabs: [] })
    useLayout.setState({ terminalOpen: wasOpen })
    runInSetup(() => openTab('sign-in'))
    openTab('worktree setup')
    expect(useSetup.getState().terminalIds).toEqual(['sign-in'])
    finishSetup(vi.fn())
    expect(places()).toEqual([
      ['sign-in', 'p'],
      ['worktree setup', null]
    ])
    expect(useLayout.getState().terminalOpen).toBe(wasOpen)
  }
  runInSetup(() => openTab('left'))
  leaveSetup()
  expect(places().at(-1)).toEqual(['left', null])
})

it('opens at the next start only when the app ended on it and nobody works there yet', () => {
  useSetup.setState({ pickedIds: ['p'] })
  expect(isSetupNext()).toBe(true)
  useWorkspace.setState({ projects: [project, { ...project, id: 'q' } as Project] })
  expect(isSetupNext()).toBe(false)
  useWorkspace.setState({ projects: [], threads: [{ id: 't' } as Thread] })
  expect(isSetupNext()).toBe(false)
  useWorkspace.setState({ threads: [] })
  leaveSetup()
  expect([useSetup.getState().isDone, isSetupNext()]).toEqual([false, false])
})

it('keeps its place when it is opened again before it is done', () => {
  useSetup.setState({ step: 'extras', languages: ['rust'], isLeft: true })
  openSetup(vi.fn())
  expect(setupSnapshot()).toMatchObject({ isDone: false, step: 'extras', projectId: 'p', languages: ['rust'] })
})

it('reads the same folder again when it is chosen again', async () => {
  const readAgain = async (times: number) => {
    await chooseProject()
    await vi.waitFor(() => expect(useSetup.getState().scan?.folder).toBe('/code/harbor'))
    expect(backend.looks).toBe(times)
  }
  await readAgain(1)
  await readAgain(2)
  expect(useSetup.getState().languages).toEqual(['go', 'rust'])
})

it('gives up on a folder that does not answer', async () => {
  vi.useFakeTimers()
  backend.isHanging = true
  const look = lookForLanguages(project)
  await vi.advanceTimersByTimeAsync(60_000)
  await look
  vi.useRealTimers()
  expect(useSetup.getState().scan).toMatchObject({ isLate: true, found: { readable: false } })
})

it('goes on with the languages that were still to install when the app ended', async () => {
  await lookForLanguages(project)
  const run = installLanguages(['rust'])
  const saved: unknown = JSON.parse(JSON.stringify(setupSnapshot()))
  await run
  backend.installs = []
  useSetup.setState(start)
  hydrateSetup(saved)
  await continueInstalls()
  expect(backend.installs).toEqual(['rust'])
  expect(setupSnapshot().installing).toEqual([])
})

it('leaves out the tools somebody left out', async () => {
  await lookForLanguages(project)
  usePlugins.setState({ installed: { rust: { tools: [] } } })
  await installLanguages(['rust'])
  expect(usePlugins.getState().installed.rust).toEqual({ tools: [] })
  expect(backend.installs).toEqual([])
})
