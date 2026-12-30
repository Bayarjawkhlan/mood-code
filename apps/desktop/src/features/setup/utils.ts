import type { useNavigate } from '@tanstack/react-router'
import { useNewThread } from '@/features/new-thread/store'
import { usePlugins } from '@/features/plugins/store'
import { installPlugin, loadCatalog, refreshStatuses } from '@/features/plugins/utils'
import { useLayout } from '@/features/shell/store'
import { useTerminals } from '@/features/terminal/store'
import { mayTabBeBusy } from '@/features/terminal/utils'
import { useTour } from '@/features/tour/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { localProjects, pickLocalProjectFolder } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import type { FolderLanguages } from '@/lib/ipc'
import { FOLDER_LIMIT_MS, SETUP_STEPS } from './constants'
import { languageState, offeredLanguages, toolsOf } from './languages'
import { isSetupPath } from './open'
import { useSetup } from './store'
import type { FolderScan, SetupStep } from './types'

type Navigate = ReturnType<typeof useNavigate>

export const stepIndex = (step: SetupStep) => SETUP_STEPS.findIndex((entry) => entry.id === step)

export const showStep = (index: number) => {
  const step = SETUP_STEPS[index]
  if (step) useSetup.setState({ step: step.id })
}

export const projectOfSetup = (projects: Array<Project>, projectId: string | null) =>
  localProjects(projects).find((project) => project.id === projectId && project.archived !== true) ?? null

const world = () => {
  const { installed, statuses, downloads } = usePlugins.getState()
  return { installed, statuses, downloads, installing: useSetup.getState().installing }
}

const UNREADABLE: FolderLanguages = { languages: [], readable: false, complete: true }

// The scan stops by itself after two seconds, but not while a network folder leaves one of its reads hanging.
const readFolder = async (folder: string): Promise<FolderScan> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<FolderScan>((resolve) => {
    timer = setTimeout(() => resolve({ folder, found: UNREADABLE, isLate: true }), FOLDER_LIMIT_MS)
  })
  const read = ipc.pluginsFolderLanguages(folder).then(
    (found) => ({ folder, found, isLate: false }),
    (error: unknown) => {
      console.error('Could not read the folder’s file names', error)
      return { folder, found: UNREADABLE, isLate: false }
    }
  )
  const scan = await Promise.race([read, late])
  clearTimeout(timer)
  return scan
}

const runLook = async (project: Project) => {
  const [scan] = await Promise.all([readFolder(project.path), loadCatalog()])
  const { plugins, isFromFolder } = offeredLanguages(usePlugins.getState().catalog ?? [], scan.found.languages)
  await refreshStatuses(plugins.map((plugin) => plugin.id))
  if (useSetup.getState().projectId !== project.id) return
  const ticked = isFromFolder
    ? plugins.filter((plugin) => languageState(plugin, world()).kind === 'available').map((plugin) => plugin.id)
    : []
  useSetup.setState((state) => ({ scan, languages: state.languages ?? ticked }))
}

const looks = new Map<string, Promise<void>>()

// Reads names only. What was ticked by hand, or before a restart, stays.
export const lookForLanguages = (project: Project): Promise<void> => {
  if (useSetup.getState().scan?.folder === project.path) return Promise.resolve()
  const look = looks.get(project.id) ?? runLook(project).finally(() => looks.delete(project.id))
  looks.set(project.id, look)
  return look
}

export const chooseProject = async () => {
  const project = await pickLocalProjectFolder()
  if (project === null) return
  useSetup.setState(({ pickedIds }) => ({
    projectId: project.id,
    pickedIds: [...new Set([...pickedIds, project.id])],
    languages: null,
    scan: null
  }))
  void lookForLanguages(project)
}

export const tickLanguage = (pluginId: string, isTicked: boolean) =>
  useSetup.setState(({ languages }) => {
    const rest = (languages ?? []).filter((id) => id !== pluginId)
    return { languages: isTicked ? [...rest, pluginId] : rest }
  })

const toolchainAnswered = () =>
  new Promise<void>((resolve) => {
    if (usePlugins.getState().toolchain === null) {
      resolve()
      return
    }
    const stop = usePlugins.subscribe((state) => {
      if (state.toolchain !== null) return
      stop()
      resolve()
    })
  })

const showTab = (tabId: string, wasPanelOpen: boolean) =>
  useSetup.setState((state) => ({
    terminalIds: [...new Set([...state.terminalIds, tabId])],
    shownTerminalId: tabId,
    isTerminalOpen: true,
    wasPanelOpen: state.wasPanelOpen ?? wasPanelOpen
  }))

// For a button of the setup that starts a command in a terminal: the setup shows that tab, and no other.
export const runInSetup = (start: () => string | null) => {
  const { terminalOpen } = useLayout.getState()
  const tabId = start()
  if (tabId !== null) showTab(tabId, terminalOpen)
}

const handleToolchainTab = (tabId: string) => {
  if (isSetupPath(window.location.pathname)) showTab(tabId, useLayout.getState().terminalOpen)
}

let isInstalling = false

// One after the other: the question before a toolchain's commands holds one plugin, and the next would replace it.
export const continueInstalls = async () => {
  if (isInstalling || useSetup.getState().installing.length === 0) return
  isInstalling = true
  try {
    await loadCatalog()
    const { catalog } = usePlugins.getState()
    if (catalog === null) return
    for (let next = useSetup.getState().installing[0]; next !== undefined; next = useSetup.getState().installing[0]) {
      const id = next
      const plugin = catalog.find((candidate) => candidate.id === id)
      if (plugin) {
        await refreshStatuses([id])
        await installPlugin(plugin, toolsOf(plugin, usePlugins.getState().installed[id]), handleToolchainTab)
      }
      useSetup.setState((state) => ({ installing: state.installing.filter((other) => other !== id) }))
      await toolchainAnswered()
    }
  } finally {
    isInstalling = false
  }
}

export const installLanguages = async (ids: ReadonlyArray<string>) => {
  const { catalog, installed, setInstalled } = usePlugins.getState()
  const plugins = (catalog ?? []).filter((plugin) => ids.includes(plugin.id))
  for (const plugin of plugins) setInstalled(plugin.id, { tools: toolsOf(plugin, installed[plugin.id]) })
  useSetup.setState((state) => ({
    languages: (state.languages ?? []).filter((id) => !ids.includes(id)),
    installing: [...new Set([...state.installing, ...plugins.map((plugin) => plugin.id)])]
  }))
  await continueInstalls()
}

// The terminal panel shows one project's tabs, so what the setup started moves only along with the person.
const handOverTerminals = (cwdKey: string | null) => {
  const { terminalIds, wasPanelOpen } = useSetup.getState()
  if (wasPanelOpen === null) return
  if (cwdKey !== null) useTerminals.getState().moveTabs(terminalIds, cwdKey)
  useLayout.getState().setTerminalOpen(wasPanelOpen || terminalIds.some(mayTabBeBusy))
  useSetup.setState({ terminalIds: [], wasPanelOpen: null })
}

// Runs for every way out. Only finishing and skipping end the setup, and they do so before they go.
export const leaveSetup = () => {
  handOverTerminals(null)
  if (!useSetup.getState().isDone) useSetup.setState({ isLeft: true })
}

// Whether a start opens the setup: it was on screen at the end, and nobody works in the app yet.
export const isSetupNext = () => {
  const { isDone, isLeft, pickedIds } = useSetup.getState()
  const { projects, threads } = useWorkspace.getState()
  return !isDone && !isLeft && threads.length === 0 && projects.every((project) => pickedIds.includes(project.id))
}

const end = () => useSetup.setState({ isDone: true, isLeft: false, returnTo: null, scan: null })

export const finishSetup = (navigate: Navigate, withTour = false) => {
  const { projects, setActiveProjectKey } = useWorkspace.getState()
  const project = projectOfSetup(projects, useSetup.getState().projectId)
  handOverTerminals(project?.id ?? null)
  end()
  // One asked for in the Help menu during the setup would open over the new thread.
  if (!withTour) useTour.getState().end()
  if (project === null) {
    void navigate({ to: '/inbox', replace: true })
    if (withTour) useTour.getState().start()
    return
  }
  setActiveProjectKey(project.id)
  void navigate({ to: '/threads', replace: true })
  const openNewThread = () => useNewThread.getState().open(project.id)
  if (withTour) useTour.getState().start(openNewThread)
  else openNewThread()
}

export const closeSetup = (navigate: Navigate) => {
  const { returnTo } = useSetup.getState()
  handOverTerminals(null)
  end()
  void navigate({ href: returnTo ?? '/inbox', replace: true })
}
