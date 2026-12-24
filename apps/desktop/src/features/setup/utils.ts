import type { useNavigate } from '@tanstack/react-router'
import { useNewThread } from '@/features/new-thread/store'
import { chosenByDefault } from '@/features/plugins/filter'
import { usePlugins } from '@/features/plugins/store'
import { installPlugin, loadCatalog, refreshStatuses } from '@/features/plugins/utils'
import { useLayout } from '@/features/shell/store'
import { useTerminals } from '@/features/terminal/store'
import { mayTabBeBusy } from '@/features/terminal/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { localProjects, pickLocalProjectFolder } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import { SETUP_STEPS } from './constants'
import { languageState, offeredLanguages } from './languages'
import { useSetup } from './store'
import type { SetupStep } from './types'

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

// Reads names only. What was ticked by hand, or before a restart, stays.
export const lookForLanguages = async (project: Project) => {
  if (useSetup.getState().scan?.folder === project.path) return
  const [found] = await Promise.all([
    ipc.pluginsFolderLanguages(project.path).catch((error: unknown) => {
      console.error('Could not read the folder’s file names', error)
      return { languages: [], readable: false, complete: true }
    }),
    loadCatalog()
  ])
  const { plugins, isFromFolder } = offeredLanguages(usePlugins.getState().catalog ?? [], found.languages)
  await refreshStatuses(plugins.map((plugin) => plugin.id))
  if (useSetup.getState().projectId !== project.id) return
  const ticked = isFromFolder
    ? plugins.filter((plugin) => languageState(plugin, world()).kind === 'available').map((plugin) => plugin.id)
    : []
  useSetup.setState((state) => ({
    scan: { folder: project.path, found },
    languages: state.languages ?? ticked
  }))
}

export const chooseProject = async () => {
  const project = await pickLocalProjectFolder()
  if (project !== null) useSetup.setState({ projectId: project.id, languages: null, scan: null })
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

let isInstalling = false

// One after the other: the question before a toolchain's commands holds one plugin, and the next would replace it.
export const installLanguages = async (ids: ReadonlyArray<string>) => {
  const { catalog, setInstalled } = usePlugins.getState()
  const plugins = (catalog ?? []).filter((plugin) => ids.includes(plugin.id))
  for (const plugin of plugins) setInstalled(plugin.id, { tools: chosenByDefault(plugin) })
  useSetup.setState((state) => ({
    languages: (state.languages ?? []).filter((id) => !ids.includes(id)),
    installing: [...new Set([...state.installing, ...plugins.map((plugin) => plugin.id)])]
  }))
  if (isInstalling) return
  isInstalling = true
  try {
    for (let next = useSetup.getState().installing[0]; next !== undefined; next = useSetup.getState().installing[0]) {
      const id = next
      const plugin = usePlugins.getState().catalog?.find((candidate) => candidate.id === id)
      if (plugin) {
        await refreshStatuses([id])
        await installPlugin(plugin, chosenByDefault(plugin))
      }
      useSetup.setState((state) => ({ installing: state.installing.filter((other) => other !== id) }))
      await toolchainAnswered()
    }
  } finally {
    isInstalling = false
  }
}

// Tabs opened from here on, so the setup shows its own commands and not the user's other terminals.
export const watchSetupTerminals = () =>
  useTerminals.subscribe((state, previous) => {
    if (state.tabs === previous.tabs) return
    const known = new Set(previous.tabs.map((tab) => tab.id))
    const added = state.tabs.filter((tab) => !known.has(tab.id) && tab.commandTitle !== null).map((tab) => tab.id)
    if (added.length === 0) return
    useSetup.setState(({ terminalIds }) => ({
      terminalIds: [...terminalIds, ...added],
      shownTerminalId: added.at(-1) ?? null,
      isTerminalOpen: true
    }))
  })

// The terminal panel shows one project's tabs, so what still runs moves to the project the setup ends in.
const handOverTerminals = (cwdKey: string | null) => {
  const { tabs, moveTabs } = useTerminals.getState()
  const own = tabs.map((tab) => tab.id).filter((id) => useSetup.getState().terminalIds.includes(id))
  if (own.length === 0) return
  if (cwdKey !== null) moveTabs(own, cwdKey)
  if (!own.some(mayTabBeBusy)) useLayout.getState().setTerminalOpen(false)
}

const end = () => useSetup.setState({ isDone: true, returnTo: null, scan: null, terminalIds: [] })

export const finishSetup = (navigate: Navigate) => {
  const { projects, setActiveProjectKey } = useWorkspace.getState()
  const project = projectOfSetup(projects, useSetup.getState().projectId)
  handOverTerminals(project?.id ?? null)
  end()
  if (project === null) {
    void navigate({ to: '/inbox', replace: true })
    return
  }
  setActiveProjectKey(project.id)
  void navigate({ to: '/threads', replace: true })
  useNewThread.getState().open(project.id)
}

export const closeSetup = (navigate: Navigate) => {
  const { returnTo } = useSetup.getState()
  handOverTerminals(null)
  end()
  void navigate({ href: returnTo ?? '/inbox', replace: true })
}
